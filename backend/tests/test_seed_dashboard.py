from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils.timezone import now

from trace.board import tick, snapshot
from trace.db import active, event, rows
from trace.management.commands.seed_dashboard import populate, UNITS, EXTRA_UNITS, REVIEWS
from trace.read import operations
from trace.seed import seed


class DashboardFixtures(TestCase):
    def test_next_day_unlocated_scan_preserves_sales_collection_and_map(self):
        seed()
        populate()
        s = active()["id"]
        event(s, "wool", "receipt", kg=60)
        before = tick()
        tomorrow = now() + timedelta(days=1)
        event(s, "mobile", "visit", scans=1)
        rows("UPDATE outbox SET occurred_at=%s WHERE scope_id=%s AND event_key='mobile'", tomorrow, s)
        with patch("trace.board.now", return_value=tomorrow):
            for _ in range(2):
                current = tick()
                self.assertEqual(current["scans"], before["scans"]+1)
                self.assertEqual(current["sales"], before["sales"])
                self.assertEqual(current["kg"], 60)
                self.assertEqual(current["unknown"], before["unknown"]+1)
                self.assertEqual(current["hierarchy"]["countries"]["rows"], before["hierarchy"]["countries"]["rows"])
                self.assertEqual(current["period_start"], before["business_day"])
                self.assertEqual(sum(current["hourly"]), current["scans"])
                self.assertEqual(snapshot(), current)
                daily = operations(active())["metrics"]
                self.assertEqual([daily[k] for k in ("sales","scans","kg")], [0,1,0])
                self.assertEqual(current["activity"]["scans"], 1)

    def test_extra_batch_only_adds_local_facts_once(self):
        seed()
        populate()
        before = tick()
        added = populate(extra=True)
        self.assertEqual(populate(extra=True)["added"], 0)
        board = tick()
        self.assertEqual(board["sales"], before["sales"] + sum(EXTRA_UNITS.values()))
        self.assertEqual(board["scans"], before["scans"] + added["scans"])
        self.assertEqual(board["sales"], board["net_sales"])
        self.assertEqual(board["unlocated_sales"], 0)
        self.assertEqual(board["coarse_scans"], 0)
        h = board["hierarchy"]
        countries = {r["code"]:r["sales"] for r in h["countries"]["rows"]}
        self.assertEqual(set(countries), {"CN", "FR", "GB", "JP", "MN", "PK"})
        for code, total in countries.items():
            expected = sum(n for k,n in EXTRA_UNITS.items() if k.startswith(code+"-"))
            if code == "CN":
                expected = before["sales"] + sum(n for k,n in EXTRA_UNITS.items() if k.isdigit())
            self.assertEqual(total, expected)
        for child, parent in [("cities","provinces"), ("provinces","countries")]:
            for row in h[parent]["rows"]:
                for key in ("sales","scans"):
                    self.assertEqual(row[key], sum(r[key] for r in h[child]["rows"]
                                                   if r["parent_code"] == row["code"]))
        for code in ("520000","110000","340000"):
            self.assertTrue(any(r["code"]==code and r["sales"]>0 for r in h["provinces"]["rows"]))


    def test_daily_import_is_additive_and_repeat_safe(self):
        seed()
        event(active()["id"], "existing", "visit", scans=1, region="150624")
        before = tick()
        result = populate()
        self.assertEqual(populate()["added"], 0)
        board = tick()
        self.assertEqual(board["sales"], sum(UNITS.values()))
        self.assertEqual(board["net_sales"], board["sales"])
        self.assertEqual(board["scans"], result["scans"] + before["scans"])
        self.assertEqual(sum(board["hourly"]), board["scans"])
        self.assertEqual(board["first_scans"], result["scans"])
        self.assertEqual(board["feedback"], len(REVIEWS))
        hierarchy = board["hierarchy"]
        self.assertEqual(len(hierarchy["provinces"]["rows"]), 4)
        self.assertEqual(len(hierarchy["cities"]["rows"]), 13)
        self.assertEqual({r["code"]:r["sales"] for r in hierarchy["districts"]["rows"]}, UNITS)
        self.assertEqual(hierarchy["countries"]["sales"], board["sales"])
        self.assertEqual(tick()["scans"], board["scans"])
        self.assertEqual(len(operations(active())["publications"]), 6)
        with patch("trace.board.now", return_value=now() + timedelta(days=2)):
            past = tick()
            self.assertTrue(past["is_historical"])
            self.assertEqual(operations(active())["metrics"], past)
            for key in ("sales", "scans", "net_sales", "feedback", "business_day", "hourly"):
                self.assertEqual(past[key], board[key])
            self.assertEqual(sum(past["hourly_first_scans"]), board["first_scans"])
            for layer in past["hierarchy"].values():
                self.assertEqual(layer["business_day"], board["business_day"])
                self.assertEqual(layer["updated_at"], past["metrics_at"])
                self.assertEqual(layer["sales"], board["sales"])
