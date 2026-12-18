from django.test import TestCase
from django.utils.timezone import localdate
from .access import staff_headers

from trace.seed import seed
from trace.board import tick


class Trace(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed()
        cls.auth = staff_headers()

    def send(self, path, role="", method="post", code=200, **body):
        url = "/api/v1/" + path
        headers = self.auth.get(role,{"HTTP_X_DEMO_ROLE":role})
        if method == "get":
            res = self.client.get(url, **headers)
        else:
            res = getattr(self.client, method)(url, {"round": 1, **body},
                                               content_type="application/json", **headers)
        self.assertEqual(res.status_code, code, res.content[:350])
        return res.json()

    def get(self, path, role="", **kw):
        return self.send(path, role, "get", **kw)

    def test_trace_and_suspend(self):
        path = "public/items/G-0286"
        item = self.get(path)
        self.assertEqual(item["finished_lot"], "C-09")
        self.assertEqual(item["origin"]["unknown_lots"], 1)
        self.assertIn("T-18", [step["lot"] for step in item["steps"]])
        report = path + "/reports/DEMO-QC-01-R1"
        self.assertTrue(self.get(report)["items"][0]["passed"])
        self.get("public/items/G-0000", code=404)
        self.send("publications/G-0286/suspend", "collector", code=403)
        self.send("publications/G-0286/suspend", "quality")
        self.get(report, code=410)
        self.get("public/items/G-0287", code=410)
        self.send("publications/G-0286/restore", "quality")
        self.get(report)

    def test_receipt(self):
        data = dict(request_id="abc", source="B-11", site="鄂托克旗", tare=1)
        self.send("receipts", "collector", gross=1, code=400, **data)
        first = self.send("receipts", "collector", gross=61, **data)
        self.assertEqual(first, self.send("receipts", "collector", gross=61, **data))
        self.send("receipts", "collector", gross=11, code=409, **data)
        path = f"receipts/{first['id']}/approve"
        self.send(path, "collector", code=403)
        self.send(path, "reviewer")
        self.send(path, "reviewer", code=409)
        self.assertEqual(tick()["kg"], 60)

    def test_quality_threshold_and_review(self):
        self.send("receipts/SG-04/approve","reviewer")
        path = "inspections/SG-04/"
        def check():
            return next(i for i in self.get("ops","quality")["inspections"] if i["lot"]=="SG-04")
        self.assertTrue(check()["can_test"])
        self.send(path+"results","quality",value="")
        self.assertEqual(check()["status"],"missing")
        self.send(path+"results","quality",value="10")
        self.assertEqual(check()["status"],"review")
        self.assertIsNone(check()["report"])
        self.send(path+"approve","quality",code=403)
        self.send(path+"approve","reviewer")
        self.assertEqual(check()["status"],"pass")
        self.assertTrue(check()["report"])
        self.send(path+"results","quality",value="11",code=409)
        self.assertEqual(len(self.get("public/items/G-0286")["reports"]),1)

    def test_failed_test_is_frozen(self):
        path = "inspections/SG-04/results"
        self.send(path,"quality",value=11,code=409)
        self.send("receipts/SG-04/approve","reviewer")
        self.send(path,"quality",value=11)
        self.send(path,"quality",value=10,code=409)
        ops = self.get("ops","admin")
        self.assertEqual(next(r for r in ops["receipts"] if r["id"]=="SG-04")["status"],"frozen")
        case = next(n for n in ops["ncr"] if n["lot"]=="SG-04")
        self.send("ncr/"+case["id"]+"/close","quality",result="让步")
        ops = self.get("ops","admin")
        self.assertEqual(next(r for r in ops["inspections"] if r["lot"]=="SG-04")["status"],"fail")
        self.assertEqual(next(r for r in ops["receipts"] if r["id"]=="SG-04")["status"],"restricted")

    def test_ncr(self):
        case = self.get("ops", "quality")["ncr"][0]
        self.send("ncr/" + case["id"] + "/close", "quality", result="退货")
        self.assertEqual(self.get("ops", "quality")["ncr"][0]["status"], "closed")
        self.assertEqual(tick()["sales"], 0)
        receipts = self.get("ops","admin")["receipts"]
        self.assertEqual(next(r for r in receipts if r["id"]=="SG-03")["status"], "returned")

    def test_source_label_cannot_overwrite_an_order(self):
        for number in ("1","2"):
            self.send("receipts","collector",gross=2,tare=0,source="M-01",
                      site="阿尔巴斯收绒站",request_id=number)
        ops = self.get("ops","admin")
        self.assertEqual([r["source"] for r in ops["receipts"][:2]], ["M-01","M-01"])
        merge = next(row for row in ops["lots"] if row["lot"]=="M-01")
        self.assertEqual(merge["stage"], "并批")
        self.assertCountEqual(merge["parents"],["SG-01","SG-02"])

    def test_field_records(self):
        for role in ("herder","factory"):
            data = dict(description="3.5 kg") if role=="factory" else dict(details=dict(
                kind="shear",site="演示牧场",date=str(localdate()),herd="B-11",proof="P-1",weight="3.5"))
            doc = self.send("records",role,request_id="abc",lot="AB-1",**data)
            self.send("records/"+doc["id"]+"/approve", role, code=403)
            self.send("records/"+doc["id"]+"/approve", "reviewer")
            own = self.get("records",role)["records"]
            self.assertEqual(len(own),1)
            self.assertEqual(own[0]["status"],"approved")

    def test_delayed_replay_does_not_count_a_suppressed_event(self):
        from trace.db import rows
        path = "public/visits"
        def scan(event):
            return self.send(path,event_id=event,session="tab",token="G-0286")
        self.assertTrue(scan("one")["counted"])
        self.assertFalse(scan("two")["counted"])
        rows("UPDATE visit SET observed_at=observed_at-interval '31 seconds'")
        self.assertFalse(scan("two")["counted"])
        self.assertTrue(scan("three")["counted"])
        self.assertEqual(tick(force_heat=True)["unknown"],2)

    def test_recorder_and_schema(self):
        from trace.db import rows
        applied = rows("SELECT name FROM public.django_migrations WHERE app='trace'")
        self.assertIn("0001_schema", [r["name"] for r in applied])

    def test_feedback_phases_and_voucher(self):
        from trace.db import rows
        for stage in ("first","year1","long"):
            self.send("me/sale-items/G-0286/feedback/"+stage, "customer", "put", answers=["手感很好"])
        self.assertEqual(len(rows("SELECT * FROM voucher")), 1)
        self.assertEqual(tick()["feedback"], 3)
        self.send("me/sale-items/G-0287/feedback/long","customer","put",code=403,answers=["手感很好"])

    def test_heat_preserves_location_precision(self):
        for i, code in enumerate(["CN", "150000", "150600", "150624", "150624", "150699", "CA"]):
            self.send("public/visits", event_id=str(i), session=str(i), region=code, token="G-0321")
        board = tick(force_heat=True)
        self.assertEqual((board["scans"], board["unknown"]), (7, 1))
        self.assertEqual(sum(board["hourly"]), 7)
        self.assertEqual(board["quality"], {"pass":1,"fail":1})
        self.assertGreater(board["batches"]["finished"], 0)
        self.assertEqual({r["code"]:r["count"] for r in board["regions"]}, {"CN":3})
        self.assertEqual(board["coarse_scans"], 3)
        self.assertEqual({r["code"]:r["count"] for r in board["divisions"]},
                         {"150600":1, "150624":2})
        self.assertEqual(tick()["divisions"], board["divisions"])
        self.send("public/visits",event_id="new",session="new",region="CN",token="G-0321")
        self.assertEqual(sum(tick()["hourly"]), 8)
        self.assertEqual(sum(tick()["hourly"]), 8)

    def test_city_sale_reaches_each_tier_once_and_returns(self):
        path = "sales/G-0321/"
        self.send(path+"confirm", "admin", region="150000", code=400)
        self.send(path+"confirm", "admin", region="150624")
        self.send(path+"confirm", "admin", region="150624", code=409)
        for i, code in enumerate(["150624","150600","150100","110101","469021"]):
            self.send("public/visits", event_id=str(i), session=str(i), region=code, token="G-0321")
        board = tick()
        self.assertEqual(board["sales"], 1)
        self.assertEqual(board["metrics_at"], board["heat_at"])
        for name, code, scans in [("districts","150624",1), ("cities","150600",2),
                                  ("provinces","150000",3), ("countries","CN",5)]:
            layer = board["hierarchy"][name]
            self.assertEqual(layer["updated_at"], board["metrics_at"])
            self.assertTrue(layer["basis"])
            self.assertEqual(layer["sales"], 1)
            row = next(r for r in layer["rows"] if r["code"] == code)
            self.assertEqual((row["sales"],row["scans"]), (1,scans))
        self.assertEqual(tick()["hierarchy"]["countries"]["scans"], 5)
        self.send(path+"return", "admin", region="420100")
        self.assertEqual(tick()["hierarchy"]["countries"]["sales"], 0)

    def test_sale_visit_reset(self):
        path = "public/visits"
        def scan(event, session):
            return self.send(path, event_id=event, token="G-0321", session=session, region="FR")
        self.assertFalse(scan("1", "a")["first"])
        self.send("sales/G-0321/confirm", "admin")
        self.assertTrue(scan("2", "b")["first"])
        self.assertFalse(scan("2", "b")["counted"])
        self.assertFalse(scan("3", "b")["counted"])
        self.assertEqual(tick()["regions"], [])
        board = tick(force_heat=True)
        self.assertEqual([board[k] for k in ("scans", "first_scans", "sales", "net_sales")], [2, 1, 0, 1])
        self.assertEqual((board["regions"], board["coarse_scans"], board["unlocated_sales"]), ([], 2, 1))
        self.send("sales/G-0321/return", "admin")
        self.assertEqual(tick()["sales"], 0)
        self.send("demo/reset", "admin")
        self.send(path, event_id="late", session="c", token="G-0286", code=409)
        self.assertEqual(self.get("dashboard/snapshot")["scans"], 0)

    def test_wardrobe_feedback(self):
        samples = {"G-0517": "C-17", "S-0168": "C-12", "G-0635": "C-35"}
        seed()
        before = tick()
        self.assertEqual((before["sales"], before["feedback"], before["scans"]), (0, 0, 0))
        for token, batch in samples.items():
            self.assertEqual(self.get("public/items/"+token)["finished_lot"], batch)
            path = f"me/sale-items/{token}/feedback/first"
            self.send(path, "other", "put", code=403, answers=["无法代填"])
            for note in ("首穿", "补充体验"):
                self.send(path, "customer", "put", answers=[note])
        self.assertEqual(tick()["feedback"], 3)
        ops = self.get("ops", "admin")
        self.assertEqual({f["token"]: f["lot"] for f in ops["feedback"]}, samples)
        self.assertTrue(all(f["answers"] == ["补充体验"] for f in ops["feedback"]))
        for code in ("G-0287", "G-0321"):
            self.send(f"me/sale-items/{code}/feedback/first", "customer", "put",
                      code=403, answers=["未购"])

    def test_feedback(self):
        path = "me/sale-items/G-0286/feedback/long"
        self.send(path, "other", "put", code=403, answers=["起球"])
        for text in ["柔软", "袖口起球"]:
            self.send(path, "customer", "put", answers=[text])
        self.assertEqual(tick()["feedback"], 1)
        ops = self.get("ops", "admin")
        self.assertEqual(len(ops["feedback"]), 1)
        counts = {row["lot"]: row["feedback_count"] for row in ops["lots"]}
        for lot in ("SG-01", "SG-02", "T-18", "C-09"):
            self.assertEqual(counts[lot], 1)
        self.assertEqual(counts["SG-03"], 0)
