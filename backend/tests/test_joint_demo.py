from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils.timezone import localdate, now

from trace import board, joint_demo, read, retail
from trace.db import active, one, rows
from trace.seed import seed
from .access import staff_headers


class LinkedDemo(TestCase):
    def setUp(self):
        seed()
        self.headers = staff_headers()
        self.scope = active()

    def verify_day(self, day):
        tag = day.strftime("LT%Y%m%d")
        for role in ("herder","collector","factory","spinner","garment","retail"):
            response = self.client.get("/api/v1/records", **self.headers[role])
            self.assertEqual(response.status_code, 200)
            body = response.json()
            if role == "retail":
                items = [x for x in body["retail"]["items"] if tag in x["token"]]
                self.assertCountEqual([x["state"] for x in items], ["available","transit","returned","sold","sold"])
            else:
                docs = [r for r in body["records"] if tag in r["lot"] or tag in r["description"]]
                self.assertEqual(len(docs), 5, role)
                self.assertEqual({r["date"] for r in docs}, {str(day)})
        ops = read.operations(self.scope)
        self.assertEqual(len([r for r in ops["records"] if tag in r["lot"]]), 20)
        self.assertEqual(len([r for r in ops["receipts"] if tag in r["source"]]), 5)
        self.assertEqual(len([r for r in ops["publications"] if tag in r["lot"]]), 5)
        self.assertEqual(len([r for r in ops["ncr"] if tag in str(r)]), 1)
        item = read.public(self.scope, "XY-C-"+tag+"-03-001")
        self.assertEqual(item["origin"]["input_lots"], 2)
        self.assertEqual(len(item["reports"]), 1)

    def test_two_days_and_idempotence(self):
        today = localdate()
        tomorrow = today + timedelta(days=1)
        for _ in range(2):
            self.assertEqual(joint_demo.enqueue(today), "done")
            self.assertEqual(joint_demo.enqueue(tomorrow), "pending")
            self.assertEqual(board.tick()["sales"], 2)
        self.verify_day(today)
        self.assertEqual(len(retail.overview(self.scope["id"])["items"]), 5)
        with patch("trace.board.now",return_value=now()+timedelta(days=1)), \
             patch("trace.validation.localdate",return_value=tomorrow):
            for _ in range(2):
                self.assertEqual(board.tick()["sales"], 4)
            self.verify_day(tomorrow)
        self.assertEqual(len(retail.overview(self.scope["id"])["items"]), 10)

    def test_failed_schedule_keeps_board_available_and_rolls_back(self):
        tomorrow = localdate()+timedelta(days=1)
        joint_demo.enqueue(tomorrow)
        with patch("trace.board.now",return_value=now()+timedelta(days=1)), \
             patch("trace.validation.localdate",return_value=tomorrow), \
             patch("trace.retail.ship",side_effect=RuntimeError("rollback")), \
             self.assertLogs("trace.joint_demo",level="ERROR"):
            self.assertEqual(board.tick()["sales"], 0)
        self.assertFalse(rows("SELECT id FROM field_record"))
        self.assertEqual(one("SELECT attempts,state FROM outbox WHERE kind=%s",joint_demo.KIND),
                         {"attempts":1,"state":"pending"})
