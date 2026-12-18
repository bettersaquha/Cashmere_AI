from django.test import TestCase
from .access import staff_headers
from django.utils.timezone import localdate

from trace.db import active, one, rows
from trace.read import published_steps
from trace.seed import seed
from trace.board import tick


class Production(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed()
        cls.auth = staff_headers()

    def api(self, role, path="records", expected=200, **body):
        url = "/api/v1/" + path
        headers = self.auth[role]
        if body or path.endswith("approve"):
            res = self.client.post(url, {"round": 1, **body}, content_type="application/json", **headers)
        else:
            res = self.client.get(url, **headers)
        self.assertEqual(res.status_code, expected, res.content[:360])
        return res.json()

    def shear(self, lot="GZ-A"):
        return dict(request_id=lot, lot=lot, details=dict(
            kind="shear", site="演示牧场", herd="B-12", date=str(localdate()),
            weight="10", proof="PF-01"))

    def approve(self, record, kind="records", expected=200):
        self.api("reviewer", kind+"/"+record["id"]+"/approve", expected)

    def receipt(self, code="GZ-A", net=6):
        return dict(request_id=code, site="演示站", operator="交接人", date=str(localdate()),
                    proof="H-01", source=code, source_lot=code, gross=str(net+1), tare="1")

    def purchase(self, code="GZ-A", net=6):
        self.approve(self.api("herder", **self.shear(code)))
        doc = self.api("collector", "receipts", **self.receipt(code,net))
        self.approve(doc,"receipts")
        path = "inspections/"+doc["id"]
        self.api("quality",path+"/results",value=10)
        self.api("reviewer",path+"/approve")
        return doc["id"]

    def process(self, *parts, lot="D-01", qty="3.9", loss="0.1"):
        return dict(lot=lot, request_id="req-"+lot,
                    details=dict(kind="process", order="WO-"+lot, site="一车间",
                                 date=str(localdate()), step="并批" if len(parts)>1 else "分梳",
                                 team="一班", inputs=[dict(lot=k, amount=v) for k,v in parts],
                                 qty=qty, loss=loss))

    def material(self, role, lot):
        return next(m for m in self.api(role)["materials"] if m["lot"]==lot)

    def spin(self, source):
        doc = self.process((source,4),lot="Y-01")
        doc["details"].update(step="纺纱",yarn_count="26Nm",plies="双股",color="米白")
        return doc

    def test_factory_cannot_impersonate_spinner_or_use_old_weaving_form(self):
        purchase = self.purchase()
        for step in ("纺纱","织造"):
            body = self.spin(purchase)
            body["details"]["step"] = step
            self.api("factory",expected=403,**body)
        self.assertEqual(self.api("factory")["records"],[])

    def test_old_pending_orders_are_rechecked_before_posting(self):
        purchase = self.purchase()
        doc = self.api("factory",**self.process((purchase,4)))
        rows("UPDATE field_record SET details=details || jsonb_build_object('step','纺纱') WHERE id=%s",doc["id"])
        self.approve(doc,expected=409)
        self.assertEqual(self.material("factory",purchase)["remaining"],6)
        self.api("reviewer",f"records/{doc['id']}/reject",reason="请交纺纱岗重录")
        self.assertEqual(self.api("factory")["records"][0]["step"],"纺纱")

    def test_same_day_public_trace_keeps_work_orders_between_their_lots(self):
        rows("UPDATE lot SET occurred_at='2024-09-08' WHERE code IN ('D-07','T-18')")
        rows("UPDATE process SET occurred_at='2024-09-08'")
        timeline = published_steps(active()["id"],"C-09",7)
        self.assertEqual([node["lot"] for node in timeline[-6:]],
                         ["M-01","D-07","W-18","T-18","F-09","C-09"])

    def test_unknown_origin_is_not_a_declared_place(self):
        trace = published_steps(active()["id"],"C-09",1)
        places = {node["lot"]:node["place"] for node in trace if node["stage"]=="抓绒"}
        self.assertEqual(places,{"GZ-01":"鄂托克旗","GZ-02":""})

    def test_legacy_note_is_labelled_without_inferring_process(self):
        self.api("factory",description="旧报工",lot="L-01",request_id="old")
        profile = self.api("factory")["profile"]
        record = self.api("factory")["records"][0]
        self.assertEqual(record.get("step"),"历史记录")
        self.assertEqual(record["operator"],profile["name"])

    def test_matching_a_store_name_does_not_post_production_to_a_store(self):
        doc = self.shear()
        doc["details"]["site"] = one("SELECT name FROM site WHERE is_store LIMIT 1")["name"]
        self.approve(self.api("herder",**doc))
        posted = one("SELECT t.is_store FROM lot l JOIN site t ON t.id=l.site_id WHERE l.code='GZ-A'")
        self.assertFalse(posted["is_store"])

    def test_garment_uses_yarn_only_and_weaving_must_be_text(self):
        purchase = self.purchase()
        self.approve(self.api("factory",**self.process((purchase,5),qty="4.9")))
        doc = self.process(("D-01",1),lot="C-01",qty=2)
        doc["details"].update(kind="finished",step="成衣",style="Y",size="M",color="白")
        self.api("garment",expected=409,**doc)
        self.approve(self.api("spinner",**self.spin("D-01")))
        doc["details"].update(inputs=[dict(lot="Y-01",amount=1)],weaving=False)
        self.api("garment",expected=400,**doc)
        self.assertEqual(self.material("garment","Y-01")["remaining"],3.9)

    def test_spinner_needs_dehaired_material_and_specifications(self):
        purchase = self.purchase()
        self.api("spinner",expected=409,**self.spin(purchase))
        self.approve(self.api("factory",**self.process((purchase,5),qty="4.9")))
        for key in ("yarn_count","plies","color"):
            body = self.spin("D-01")
            del body["details"][key]
            self.api("spinner",expected=400,**body)
        self.api("factory",expected=409,**self.process(("D-01",4),lot="D-02"))
        self.assertEqual(self.material("spinner","D-01")["remaining"],4.9)

    def test_full_lineage_and_single_items(self):
        a = self.purchase()
        b = self.purchase("GZ-B",4)
        self.assertEqual(self.material("collector","GZ-A")["remaining"],4)
        merge = self.process((a,6),(b,4),qty="9.6",loss="0.4")
        doc = self.api("factory",**merge)
        self.assertEqual(self.api("factory",**merge),doc)
        self.assertEqual(self.material("factory",a)["remaining"],6)
        self.approve(doc)
        self.approve(doc,expected=409)
        self.assertEqual(self.material("factory",a)["status"],"exhausted")
        self.assertNotIn("D-01",[m["lot"] for m in self.api("factory")["materials"]])
        self.assertEqual(self.material("spinner","D-01")["stage"],"分梳")
        self.assertEqual(self.material("spinner","D-01")["remaining"],9.6)
        self.approve(self.api("spinner",**self.spin("D-01")))
        self.assertEqual(self.material("spinner","D-01")["remaining"],5.6)
        self.assertEqual(self.material("garment","Y-01")["stage"],"纺纱")
        finished = self.process(("Y-01","1.21"),lot="C-16",qty=3)
        finished["details"].pop("loss")
        finished["details"].update(kind="finished",step="成衣",style="Y1",color="白",size="M",weaving="平针")
        self.approve(self.api("garment",**finished))
        record = self.api("garment")["records"][0]
        self.assertEqual(len(set(record["items"])),3)
        self.assertIn("平针",record["description"])
        self.assertEqual(self.material("garment","Y-01")["remaining"],2.69)
        ops = self.api("admin","ops")
        spin = next(r for r in ops["records"] if r["lot"]=="Y-01")
        self.assertEqual((spin["step"],spin["site"],spin["operator"]),
                         ("纺纱","一车间",self.api("spinner")["profile"]["name"]))
        for spec in ("26Nm","双股","米白"):
            self.assertIn(spec,spin["description"])
        graph = {r["lot"]:r["parents"] for r in ops["lots"]}
        self.assertCountEqual(graph["WO-D-01"],[a,b])
        self.assertEqual(graph[a],["GZ-A"])
        self.assertEqual(graph["C-16"],["WO-C-16"])
        timeline = published_steps(active()["id"],"C-16",1)
        sequence = [node["lot"] for node in timeline]
        for node in timeline:
            for parent in node["parents"]:
                self.assertLess(sequence.index(parent),sequence.index(node["lot"]))
            self.assertNotIn("operator",node)
        self.assertNotIn("C-16",[p["lot"] for p in ops["publications"]])
        self.assertEqual(tick()["kg"],10)

    def test_invalid_order_cannot_deduct_or_create_lot(self):
        a = self.purchase()
        for payload in (self.process((a,4),qty="4.1"), self.process((a,2),(a,2)),
                        self.process((a,4),lot=a), self.process((a,"4.0001"))):
            self.api("factory",expected=400,**payload)
        self.api("factory",expected=409,**self.process((a,4),lot="M-01"))
        self.assertEqual(self.material("factory",a)["remaining"],6)
        self.assertEqual(self.api("factory")["records"],[])

    def test_only_released_lots_may_be_used(self):
        for code in ("SG-03","SG-04","SG-01","GZ-04","unknown"):
            self.api("factory",expected=409,**self.process((code,4)))
        self.assertEqual(self.material("factory","SG-03")["status"],"frozen")
        self.assertEqual(self.material("factory","SG-04")["status"],"pending")
        self.assertEqual(self.api("herder")["materials"],[])
        self.api("factory",expected=403,**self.shear())
        self.api("herder",expected=403,**self.process(("SG-04",4)))

    def test_recheck_at_approval_no_double_consumption(self):
        a = self.purchase()
        first = self.api("factory",**self.process((a,4)))
        second = self.api("factory",**self.process((a,4),lot="D-02"))
        self.approve(first)
        self.approve(second,expected=409)
        self.assertEqual(self.material("factory",a)["remaining"],2)
        self.assertIsNone(one("SELECT id FROM lot WHERE code='D-02'"))
        self.assertEqual(self.api("factory")["records"][0]["status"],"pending")
        self.api("reviewer",f"records/{second['id']}/reject",reason="请按剩余 2 kg 调整")
        result = self.api("factory")["records"][0]
        self.assertEqual(result["reason"],"请按剩余 2 kg 调整")
        self.assertEqual(result["status"],"rejected")
        revised = self.process((a,2),lot="D-02",qty="1.9")
        revised["request_id"] = "revised"
        self.approve(self.api("factory",**revised))
        self.assertEqual(self.material("factory",a)["remaining"],0)

    def test_no_direct_purchase_to_finished(self):
        a = self.purchase()
        body = self.process((a,1),qty=2)
        body["details"].update(kind="finished",step="成衣",style="Y",size="M",color="黑")
        self.api("factory",expected=403,**body)
        self.api("garment",expected=409,**body)
        self.assertEqual(self.material("factory",a)["remaining"],6)

    def test_no_cross_farm_reuse(self):
        payload = self.shear()
        payload["details"]["herd"] = "B-07"
        self.api("herder",expected=409,**payload)
        self.approve(self.api("herder",**self.shear()))
        other = self.shear("GZ-B")
        other["details"]["site"] = "不同牧场"
        self.api("herder",expected=409,**other)

    def test_receipt_rejection_does_not_change_stock(self):
        self.approve(self.api("herder",**self.shear()))
        doc = self.api("collector","receipts",**self.receipt())
        path = "receipts/"+doc["id"]+"/reject"
        self.api("collector",path,403,reason="错误")
        self.api("reviewer",path,400,reason="")
        self.api("reviewer",path,reason="皮重不一致")
        self.approve(doc,"receipts",409)
        record = self.api("collector")["records"][0]
        self.assertEqual((record["status"],record["reason"]),("rejected","皮重不一致"))
        self.assertEqual(self.material("collector","GZ-A")["remaining"],10)
        self.assertNotIn(doc["id"],[r["lot"] for r in self.api("factory")["materials"]])
        self.assertEqual(tick()["kg"],0)

    def test_pending_shear_and_duplicate_numbers(self):
        doc = self.api("herder",**self.shear())
        self.api("collector","receipts",409,**self.receipt())
        self.api("herder",expected=409,**dict(self.shear(),request_id="new"))
        self.approve(doc)
        self.api("collector","receipts",409,**self.receipt(net=11))
        self.assertEqual(self.material("collector","GZ-A")["remaining"],10)
        self.assertEqual(tick()["kg"],0)
