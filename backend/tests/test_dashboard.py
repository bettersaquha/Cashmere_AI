from datetime import timedelta
from unittest.mock import patch

from django.db import IntegrityError, OperationalError, transaction
from django.test import TestCase
from django.utils.timezone import localtime, now

from trace.board import tick, snapshot
from trace.db import active, event, one, rows
from trace.rollup import AREAS, rollup, warn_once
from trace.seed import seed
from trace.read import operations


class Dashboard(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed()
        cls.scope = active()["id"]

    def test_feedback_only_day_keeps_regional_day_and_live_feedback(self):
        today = now().replace(hour=4)
        yesterday = today - timedelta(days=1)
        def emit(key, at, **data):
            event(self.scope, key, "visit" if "scans" in data else "feedback", **data)
            rows("UPDATE outbox SET occurred_at=%s WHERE scope_id=%s AND event_key=%s", at, self.scope, key)
        emit("scan", yesterday, scans=3, region="150624")
        emit("old", yesterday, feedback=6)
        emit("new", today, feedback=1)
        with patch("trace.board.now", return_value=today):
            for _ in range(2):
                board = tick()
                self.assertEqual(snapshot(), board)
                self.assertEqual(board["period_start"], yesterday.date().isoformat())
                self.assertEqual(board["business_day"], today.date().isoformat())
                self.assertFalse(board["is_historical"])
                self.assertEqual(board["hierarchy"]["countries"]["scans"], 3)
                self.assertEqual(sum(board["hourly"]), 3)
                self.assertEqual(board["feedback"], 7)
                self.assertEqual(board["activity"]["feedback"], 1)
                ops = operations(active())["metrics"]
                self.assertEqual(ops["business_day"], today.date().isoformat())
                self.assertEqual((ops["feedback"], ops["scans"]), (1, 0))
            emit("late", yesterday, scans=1, region="150624")
            self.assertEqual(sum(tick()["hourly"]), 4)
            emit("live", today, scans=1, region="150624")
            current = tick()
            self.assertFalse(current["is_historical"])
            self.assertEqual((current["scans"], current["feedback"]), (5, 7))
            self.assertEqual((current["activity"]["scans"], current["activity"]["feedback"]), (1, 1))

    def test_empty_and_cached_panels(self):
        first = tick()
        self.assertEqual(first["sales"], 0)
        self.assertFalse(first["is_historical"])
        self.assertEqual(first["business_day"], localtime().date().isoformat())
        self.assertTrue(all(not layer["rows"] for layer in first["hierarchy"].values()))
        with patch("trace.board.panel_totals", side_effect=AssertionError("cache missed")):
            second = tick()
        self.assertEqual(first["quality"], second["quality"])
        self.assertEqual(first["batches"], second["batches"])
        rows("UPDATE inspection SET result=result WHERE scope_id=%s", self.scope)
        with patch("trace.board.panel_totals", return_value={"quality": {}, "batches": {}}) as recompute:
            tick()
            recompute.assert_called_once_with(self.scope)

    def test_duplicate_future_late_and_previous_day(self):
        t = localtime().replace(hour=16, minute=0)
        def daily():
            tick()
            return snapshot(for_ops=True)
        def enqueue(key, dt):
            event(self.scope, key, "visit", region="150624", scans=1)
            rows("UPDATE outbox SET occurred_at=%s WHERE scope_id=%s AND event_key=%s", dt, self.scope, key)
        enqueue("now", t)
        enqueue("future", t+timedelta(seconds=1))
        with self.assertRaises(IntegrityError), transaction.atomic():
            enqueue("now", t)
        with patch("trace.board.now", return_value=t):
            self.assertEqual(tick()["scans"], 1)
            enqueue("late", t-timedelta(hours=3))
            enqueue("old", t-timedelta(days=1))
            board = daily()
            self.assertEqual(board["hourly"][13], 1)
            self.assertEqual(board["hierarchy"]["countries"]["scans"], 2)
            self.assertEqual(daily()["scans"], 2)
            self.assertEqual(snapshot()["scans"], 3)
        with patch("trace.board.now", return_value=t+timedelta(seconds=2)):
            self.assertEqual(daily()["scans"], 3)
            self.assertEqual(snapshot()["scans"], 4)
        with patch("trace.board.now", return_value=t+timedelta(days=1)):
            board = daily()
            self.assertEqual((board["scans"], sum(board["hourly"])), (3, 3))
            self.assertTrue(board["is_historical"])
            self.assertEqual(board["business_day"], t.date().isoformat())
            enqueue("later", t-timedelta(hours=1))
            self.assertEqual(tick()["hourly"][15], 1)
        today = t+timedelta(days=3)
        with patch("trace.board.now", return_value=today):
            self.assertEqual(daily()["scans"], 4)
            enqueue("today", today)
            current = daily()
            self.assertFalse(current["is_historical"])
            self.assertEqual(current["business_day"], today.date().isoformat())
            self.assertEqual((current["scans"], sum(current["hourly"])), (1, 1))
            self.assertEqual(current["hierarchy"]["countries"]["scans"], 1)
            self.assertEqual(snapshot()["hierarchy"]["countries"]["scans"], 6)
            self.assertEqual(sum(snapshot()["hourly"]), 6)

    def test_failure_rolls_back_pending_and_preserves_snapshot(self):
        tick()
        before = snapshot()
        event(self.scope, "in-flight", "visit", region="420100", scans=1)
        with patch("trace.board.rollup", side_effect=OperationalError("connection lost")):
            with self.assertRaises(OperationalError):
                tick()
        self.assertEqual(snapshot(), before)
        self.assertEqual(one("SELECT state FROM outbox WHERE scope_id=%s AND event_key='in-flight'",
                             self.scope)["state"], "pending")
        self.assertEqual(tick()["scans"], 1)
        self.assertEqual(tick()["scans"], 1)

    def test_missing_parent_keeps_lower_total_without_splitting(self):
        warn_once.cache_clear()
        with patch.dict(AREAS, {"150600": ["鄂尔多斯市","missing","city"]}):
            with self.assertLogs("trace.rollup", level="WARNING"):
                result = rollup({"150624":3}, {"150600":4, "CN":5, "150000":11}, now())
        self.assertEqual(result["unlocated_sales"], 16)
        self.assertEqual(result["hierarchy"]["countries"]["sales"], 4)
        self.assertEqual(result["hierarchy"]["countries"]["scans"], 3)
        self.assertEqual(result["hierarchy"]["provinces"]["rows"][0]["name"], "未匹配省区")
