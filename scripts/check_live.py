"""Test the running loopback services. Writes only with --new-round, in a fresh demo round."""
import json
import sys
import time
from datetime import datetime
from urllib.request import Request, urlopen
from urllib.error import HTTPError

BASE = "http://127.0.0.1:8765/api/v1/"


def api(path, role="", **data):
    base = "http://127.0.0.1:5173/api/v1/" if role else BASE
    req = Request(base + path, data=json.dumps(data).encode() if data else None,
                  headers={"X-Demo-Role": role, "Content-Type": "application/json"})
    with urlopen(req, timeout=8) as res:
        return json.load(res)


def frames():
    with urlopen("http://127.0.0.1:5174/api/v1/dashboard/stream", timeout=9) as sse:
        for line in sse:
            if line.startswith(b"data: "):
                yield json.loads(line[6:])


def check():
    current = api("demo")
    assert current["dataset"] == "demo"
    assert api("public/items/G-0286")["finished_lot"] == "C-09"
    assert api("ops","admin")["round"] == current["round"]
    for url in ("http://127.0.0.1:5173/ops","http://127.0.0.1:5174/"):
        with urlopen(url, timeout=5) as page:
            assert page.status == 200
    stream = frames()
    try:
        previous = next(stream)
        for _ in range(3):
            board = next(stream)
            assert board["round"] == current["round"] and board["seq"] == previous["seq"] + 1
            assert board["metrics_at"] == board["heat_at"]
            gap = (datetime.fromisoformat(board["metrics_at"]) -
                   datetime.fromisoformat(previous["metrics_at"])).total_seconds()
            assert 1.4 < gap < 2.6, gap
            for key in ("cities", "provinces", "countries"):
                layer = board["hierarchy"][key]
                assert layer["sales"] == board["sales"] == sum(row["sales"] for row in layer["rows"])
                assert layer["scans"] + board["unknown"] + board["coarse_scans"] == board["scans"]
            print("SSE", board["seq"], "interval", round(gap, 3))
            previous = board
    finally:
        stream.close()
    print("Read check OK", current)
    if "--new-round" not in sys.argv:
        return
    r = api("demo/reset","admin",round=current["round"])["round"]
    try:
        api("receipts/SG-04/approve","reviewer",round=r-1)
        raise AssertionError("stale round accepted")
    except HTTPError as e:
        assert e.code == 409
    api("receipts/SG-04/approve","reviewer",round=r)
    api("inspections/SG-04/results","quality",round=r,value="11")
    assert any(n["lot"]=="SG-04" for n in api("ops","admin")["ncr"])
    for event,region in [("one","FR"),("two","FR"),("three",None),("three",None)]:
        counted = api("public/visits", event_id=event, session=event, round=r, region=region,
                      token="G-0286")
        print(event,counted)
    previous = None
    start = time.monotonic()
    changes = []
    for snapshot in frames():
        assert snapshot["round"] == r and snapshot["sales"] == 0
        metrics = datetime.fromisoformat(snapshot["metrics_at"])
        heat = datetime.fromisoformat(snapshot["heat_at"])
        print(snapshot["seq"], metrics.time(), heat.time(), snapshot["scans"], snapshot["regions"])
        if previous:
            assert previous["seq"] < snapshot["seq"]
            gap = (metrics - datetime.fromisoformat(previous["metrics_at"])).total_seconds()
            # Reset creates seq=0 immediately, partway through the worker cycle.
            if previous["seq"] > 0:
                assert 1.4 < gap < 2.6, gap
            if snapshot["heat_at"] != previous["heat_at"]:
                changes.append(heat)
        previous = snapshot
        if len(changes) >= 2:
            break
        assert time.monotonic() - start < 32
    assert 1.4 < (changes[-1]-changes[-2]).total_seconds() < 2.6
    assert snapshot["scans"] == 3 and snapshot["first_scans"] == 1 and snapshot["kg"] == 60
    assert snapshot["unknown"] == 1 and snapshot["regions"] == [] and snapshot["coarse_scans"] == 2
    assert next(frames())["seq"] >= snapshot["seq"]
    print("SSE reconnect OK. New clean demo", api("demo/reset","admin",round=r))


if __name__ == "__main__":
    check()
