"""Consume each transactional event once. Publish a single atomic two-second snapshot."""
import asyncio
import json
import logging
from collections import Counter
from datetime import datetime, timedelta
from threading import Lock
from time import monotonic

from asgiref.sync import sync_to_async
from django.db import DatabaseError, connections, transaction
from django.http import StreamingHttpResponse
from django.utils.timezone import now, localdate, localtime
from django.views.decorators.http import require_GET

from .db import active, rows, one, insert
from .rollup import REGIONS, is_local, rollup

INTERVAL = 2
log = logging.getLogger(__name__)
ZERO = dict(scans=0, first_scans=0, sales=0, kg=0, feedback=0)


def init_board(s):
    t = now()
    insert("board_snapshot", scope_id=s, seq=0, numbers=dict(
        ZERO, net_sales=0, business_day=localdate(t).isoformat(), is_historical=False),
           heat=rollup({}, {}, t),
           numbers_at=t, heat_at=t)


def display(numbers, heat, for_ops=False):
    # The hall and ops read different windows of the same committed events.
    period = numbers.pop("period", None)
    numbers.pop("regional", None)  # snapshots written before the period view
    if for_ops or not period:
        return numbers | heat
    activity = {key: numbers[key] for key in ("business_day", "is_historical", "feedback", "kg", "scans")}
    activity["sales"] = heat["sales"]
    return heat | period | {"activity": activity}


def snapshot(scope=None, *, for_ops=False):
    scope = scope or active()
    state = one("SELECT * FROM board_snapshot WHERE scope_id=%s", scope["id"])
    return dict(round=scope["round"], dataset="demo", seq=state["seq"],
                metrics_at=state["numbers_at"].isoformat(), heat_at=state["heat_at"].isoformat(),
                **display(json.loads(state["numbers"]), json.loads(state["heat"]), for_ops))


def panel_totals(scope):
    # Only publish counts, never individual visits, staff or inspection details.
    lots = rows("""SELECT kind,count(*) AS n FROM lot l WHERE l.scope_id=%s
                   AND NOT EXISTS (SELECT 1 FROM receipt_line x JOIN receipt r ON r.id=x.receipt_id
                                   WHERE x.purchase_id=l.id AND r.state='rejected')
                   GROUP BY kind""", scope)
    inspections = rows("""SELECT result,count(*) AS n FROM inspection
                          WHERE scope_id=%s GROUP BY result""", scope)
    return {"batches": {r["kind"]:r["n"] for r in lots},
            "quality": {r["result"]:r["n"] for r in inspections}}


def business_period(scope_id, stamp):
    # Include daily events and directly imported sales, excluding undated legacy fixtures.
    today = localdate(stamp)
    metrics = one("""SELECT min(business_day) AS first, max(business_day) AS last
                     FROM daily_metric WHERE scope_id=%s AND business_day<=%s AND region='all'""",
                  scope_id, today)
    sales = one("""SELECT min(sold_at) AS first, max(sold_at) AS last FROM sale_item
                   WHERE scope_id=%s AND state='sold' AND region IS NOT NULL AND sold_at<=%s""",
                scope_id, stamp)
    days = [day for day in metrics.values() if day]
    days.extend(localdate(dt) for dt in sales.values() if dt)
    return (min(days), max(days)) if days else (today, today)


@transaction.atomic
def tick(force_heat=False):
    from .joint_demo import KIND, run_due
    scope = active("FOR SHARE OF s")
    if not scope:
        return
    s = scope["id"]
    state = one("""SELECT seq,numbers,heat->'batches' AS batches,
                          heat->'quality' AS quality
                   FROM board_snapshot WHERE scope_id=%s FOR UPDATE""", s)
    t = now()
    run_due(s, t)
    pending = rows("""WITH batch AS (
                          SELECT id FROM outbox
                          WHERE scope_id=%s AND state='pending' AND occurred_at <= %s AND kind<>%s
                          ORDER BY occurred_at,id LIMIT 10000 FOR UPDATE SKIP LOCKED
                      )
                      UPDATE outbox o SET state='done', updated_at=now()
                      FROM batch WHERE o.id=batch.id RETURNING o.payload,o.occurred_at""", s, t, KIND)
    deltas = Counter()
    for e in pending:
        data = json.loads(e["payload"])
        day = localdate(e["occurred_at"])
        for metric in ZERO:
            if data.get(metric):
                deltas[day, metric, "all"] += data[metric]
        if data.get("scans"):
            deltas[day, "heat", data.get("region") or "unknown"] += data["scans"]
    for (day, metric, region), value in deltas.items():
        rows("""INSERT INTO daily_metric(scope_id,business_day,metric,region,value)
                VALUES (%s,%s,%s,%s,%s) ON CONFLICT(scope_id,business_day,metric,region)
                DO UPDATE SET value=daily_metric.value+excluded.value,updated_at=now()""",
             s, day, metric, region, value)
    start, day = business_period(s, t)
    previous = json.loads(state["numbers"])
    numbers, heat = window_totals(s, day, day, t, pending, previous)
    if start < day:
        cumulative, regions = window_totals(s, start, day, t, pending, previous.get("period", {}))
        numbers["period"] = cumulative | regions
    dirty = one("DELETE FROM board_dirty WHERE scope_id=%s RETURNING scope_id", s)
    if dirty or force_heat or state["batches"] is None or state["quality"] is None:
        heat.update(panel_totals(s))
    else:
        heat.update(batches=json.loads(state["batches"]), quality=json.loads(state["quality"]))
    rows("""UPDATE board_snapshot SET seq=seq+1,numbers=%s,numbers_at=%s,heat=%s,heat_at=%s
            WHERE scope_id=%s""", json.dumps(numbers), t, json.dumps(heat), t, s)
    return dict(round=scope["round"], dataset="demo", seq=state["seq"]+1,
                metrics_at=t.isoformat(), heat_at=t.isoformat(), **display(numbers, heat))


def window_totals(s, start, day, t, pending, previous):
    numbers = dict(ZERO, business_day=day.isoformat(), is_historical=day != localdate(t))
    if start < day:
        numbers["period_start"] = start.isoformat()
    midnight = datetime.combine(start, datetime.min.time(), tzinfo=localtime(t).tzinfo)
    end = midnight + timedelta(days=(day-start).days+1)
    # A new day extends the cumulative window. Rebuild only when its start changes.
    hourly = previous.get("hourly")
    first = previous.get("hourly_first_scans")
    if hourly is None or first is None or previous.get("period_start", previous.get("business_day")) != start.isoformat():
        hourly, first = [0] * 24, [0] * 24
        for r in rows("""SELECT extract(hour FROM occurred_at AT TIME ZONE 'Asia/Shanghai')::int AS hour,
                                sum(coalesce((payload->>'scans')::int,0)) AS n,
                                sum(coalesce((payload->>'first_scans')::int,0)) AS first
                         FROM outbox WHERE scope_id=%s AND kind='visit' AND state='done'
                           AND occurred_at >= %s AND occurred_at < %s GROUP BY 1""",
                      s, midnight, end):
            hourly[r["hour"]] = r["n"]
            first[r["hour"]] = r["first"]
    else:
        for e in pending:
            if midnight <= e["occurred_at"] < end:
                hour = localtime(e["occurred_at"]).hour
                data = json.loads(e["payload"])
                hourly[hour] += data.get("scans", 0)
                first[hour] += data.get("first_scans", 0)
    numbers.update(hourly=hourly, hourly_first_scans=first)
    # The time index bounds the raw sales read. Returns remove the original
    # sale from its sale-day cohort; the ledger net remains separate for ops.
    sales = {r["region"]: r["n"] for r in rows("""
        SELECT region, count(*) AS n FROM sale_item
        WHERE scope_id=%s AND state='sold' AND sold_at >= %s AND sold_at < %s AND sold_at <= %s
        GROUP BY region""", s, midnight, end, t)}
    scans = {}
    for row in rows("""SELECT metric,region,sum(value) AS value FROM daily_metric
                       WHERE scope_id=%s AND business_day BETWEEN %s AND %s
                       GROUP BY metric,region""", s, start, day):
        k, r, val = row["metric"], row["region"], row["value"]
        if k in ZERO and r == "all":
            numbers[k] = float(val) if k == "kg" else int(val)
        elif k == "heat":
            scans[r] = int(val)
    numbers["net_sales"] = numbers.pop("sales")
    heat = rollup(scans, sales, t, business_day=day, period_start=numbers.get("period_start"))
    heat["divisions"] = [dict(code=r, name=REGIONS[r], count=scans[r])
                         for r in sorted(scans) if is_local(r)]
    return numbers, heat


# Coalesce simultaneous viewers in the API process, never cache uncommitted ticks.
_cache_lock = Lock()
_cached = None
_expires = 0.0


@sync_to_async(thread_sensitive=False)
def read_and_close():
    global _cached, _expires
    with _cache_lock:
        if monotonic() < _expires:
            return _cached
        try:
            scope = active()
            if not scope:
                return None
            _cached = snapshot(scope)
            _expires = monotonic() + .2
            return _cached
        finally:
            connections.close_all()


@require_GET
async def stream(request):
    async def messages():
        last = None
        while True:
            try:
                current = await read_and_close()
            except DatabaseError:
                log.exception("看板快照暂不可用，等待数据库恢复")
                current = None
            if not current:
                await asyncio.sleep(INTERVAL)
                continue
            key = (current["round"],current["seq"])
            if last != key:
                yield f"id: {key[0]}-{key[1]}\ndata: {json.dumps(current, ensure_ascii=False)}\n\n"
                last = key
            age = (now() - datetime.fromisoformat(current["metrics_at"])).total_seconds()
            delay = INTERVAL if age > INTERVAL * 2 else min(INTERVAL, max(.25, INTERVAL + .08 - age))
            await asyncio.sleep(delay)

    response = StreamingHttpResponse(messages(), content_type="text/event-stream")
    response["Cache-Control"] = "no-store"
    response["X-Accel-Buffering"] = "no"
    return response
