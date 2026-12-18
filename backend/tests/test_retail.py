from uuid import uuid4
from django.test import TestCase
from django.utils.timezone import localdate

from trace import staff
from trace.board import tick
from trace.db import one
from trace.seed import seed
from .access import staff_headers


class Retail(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed()
        cls.headers = staff_headers()

    def call(self, role, path, expected=200, **data):
        headers = self.headers.get(role, {})
        url = "/api/v1/"+path
        if data or path.endswith(("approve","publish","suspend","restore")):
            res = self.client.post(url, {"round":1,**data}, content_type="application/json", **headers)
        else:
            res = self.client.get(url, **headers)
        self.assertEqual(res.status_code,expected,(path,res.content[:280]))
        return res.json()

    def trade(self, role, action, expected=200, **kw):
        kw.setdefault("request_id",uuid4().hex)
        return self.call(role,"retail/"+action,expected,**kw)

    def finish(self, output_lot="C-21"):
        self.call("reviewer","receipts/SG-04/approve")
        self.call("quality","inspections/SG-04/results",value=9)
        self.call("reviewer","inspections/SG-04/approve")
        for role,stage,src,lot,weight,output,fields in [
            ("factory","分梳","SG-04","D-21",10,9,{"loss":"1"}),
            ("spinner","纺纱","D-21","Y-21",9,8,
             {"loss":"1","yarn_count":"26","plies":"2","color":"白"}),
            ("garment","成衣","Y-21",output_lot,8,3,
             {"style":"VIP","color":"白","size":"M","weaving":"平针"})]:
            details=dict(kind="finished" if role=="garment" else "process",step=stage,
                         date=str(localdate()),site="工厂",team="一班",order="WO-"+lot,
                         inputs=[dict(lot=src,amount=weight)],qty=output,**fields)
            doc = self.call(role,"records",lot=lot,request_id=lot,details=details)
            self.call("reviewer","records/"+doc["id"]+"/approve")

    def release(self):
        self.finish()
        self.call("quality","publications/C-21/publish",409)
        self.call("quality","inspections/C-21/results",value="")
        self.call("quality","inspections/C-21/results",value=9)
        self.call("quality","publications/C-21/publish",409)
        report = self.call("reviewer","inspections/C-21/approve")["report"]
        self.call(None,"public/items/XY-C-21-001",404)
        self.call("quality","publications/C-21/publish")
        self.call("quality","publications/C-21/publish",409)
        page = self.call(None,"public/items/XY-C-21-001")
        self.assertEqual(page["reports"][0]["id"],report)
        signed = self.call(None,"public/items/XY-C-21-001/reports/"+report)
        self.assertEqual([r["value"] for r in signed["items"]],[9])
        self.assertEqual(page["origin"],dict(declared=[],input_lots=1,unknown_lots=1))
        self.assertTrue({"SG-04","D-21","Y-21","C-21"} <= {r["lot"] for r in page["steps"]})
        return "XY-C-21-001"

    def test_release_ship_sell_and_return(self):
        item = self.release()
        ops = self.call("admin","ops")
        self.assertEqual(len(ops["staff"]),6)
        self.assertIn("WO-Y-21", [r.get("order") for r in ops["records"]])
        self.assertEqual(len(ops["retail"]["items"]),3)
        store = ops["retail"]["stores"][0]["id"]
        self.trade("factory","sell",403,token=item)
        self.trade("retail","ship",403,store_id=store,items=[item])
        self.trade("admin","ship",409,store_id=store,items=[item,"G-0321"])
        shipment = self.trade("admin","ship",store_id=store,items=[item])["order"]
        self.trade("retail","sell",409,token=item)
        self.trade("retail","receive",order=shipment)
        self.trade("retail","receive",409,order=shipment)
        self.assertTrue(self.call("retail","records")["retail"]["items"][0]["sellable"])
        self.call("quality","publications/"+item+"/suspend")
        self.assertFalse(self.call("retail","records")["retail"]["items"][0]["sellable"])
        self.trade("retail","sell",409,token=item)
        self.call("quality","publications/"+item+"/restore")
        sale = self.trade("retail","sell",token=item,request_id="one")
        self.assertEqual(sale,self.trade("retail","sell",token=item,request_id="one"))
        self.trade("retail","sell",409,token=item)
        self.assertEqual(tick()["sales"],1)
        self.call(None,"public/visits",token=item,session="visitor",event_id="visit-1",region="420100")
        self.call(None,"public/visits",token=item,session="visitor",event_id="visit-1",region="420100")
        snapshot = tick()
        self.assertEqual((snapshot["sales"],snapshot["scans"],snapshot["first_scans"]),(1,1,1))
        self.assertEqual({r["code"]:(r["sales"],r["scans"]) for r in snapshot["hierarchy"]["cities"]["rows"]},
                         {"150600":(1,0),"420100":(0,1)})
        self.trade("retail","return",409,token=item,order="wrong",reason="不合适")
        self.trade("retail","return",token=item,order=sale["order"],reason="不合适")
        self.trade("retail","return",409,token=item,order=sale["order"],reason="不合适")
        self.trade("retail","sell",409,token=item)
        self.assertEqual(tick()["sales"],0)
        self.trade("admin","restock",token=item,reason="验收通过")
        self.trade("retail","sell",token=item)
        self.assertEqual(one("SELECT remaining FROM lot WHERE code='C-21'")["remaining"],2)
        self.assertEqual(tick()["sales"],1)

    def test_isolated_item_cannot_be_sold(self):
        item = self.release()
        store = self.call("retail","records")["retail"]["stores"][0]["id"]
        code = self.trade("admin","ship",store_id=store,items=[item,"XY-C-21-002"])["order"]
        self.trade("retail","receive",order=code)
        sale = self.trade("retail","sell",token=item)
        self.trade("retail","return",token=item,order=sale["order"],reason="破损")
        self.trade("admin","isolate",token=item,reason="破损待处理")
        self.trade("retail","sell",409,token=item)
        self.trade("admin","restock",409,token=item,reason="不可直接回库")
        shop = self.call("retail","records")["retail"]
        self.assertEqual([r["state"] for r in shop["items"]],["isolated","available"])
        self.assertIn(sale["order"],[r["order"] for r in shop["history"]])

    def test_store_isolation_and_cancel(self):
        item = self.release()
        self.trade("admin","store",name="二店",region="420100")
        key = staff.issue("worker-second","retail","张三","二店")
        login = self.call(None,"staff/login",code=key)
        self.headers["second"]={"HTTP_AUTHORIZATION":"Bearer "+login["token"]}
        store = self.call("second","records")["retail"]["stores"][0]
        self.assertEqual(store["name"],"二店")
        shipment = self.trade("admin","ship",store_id=store["id"],items=[item])["order"]
        self.assertEqual(self.call("retail","records")["retail"]["orders"],[])
        self.trade("retail","receive",409,order=shipment)
        self.trade("admin","cancel",order=shipment,reason="错发")
        self.trade("second","receive",409,order=shipment)
        self.assertEqual(self.call("second","records")["retail"]["items"],[])
        self.assertEqual(self.call("admin","ops")["retail"]["items"][0]["state"],"warehouse")

        seed(reset=True)
        new_store = self.call("second","records")["retail"]["stores"][0]
        self.assertEqual((new_store["name"], new_store["region"]),("二店","420100"))
        self.assertNotEqual(store["id"],new_store["id"])

    def test_numeric_lot_pass_and_fail_have_unique_numbers(self):
        self.finish("01")
        self.call("quality","inspections/01/results",value=8)
        number = self.call("reviewer","inspections/01/approve")["report"]
        self.assertNotEqual(number,"DEMO-QC-01-R1")

    def test_failed_inspection_stays_blocked(self):
        self.finish("03")
        self.call("quality","inspections/03/results",value=12)
        self.call("quality","publications/03/publish",409)
        self.assertEqual(one("SELECT release_state FROM lot WHERE code='03'")["release_state"],"frozen")
        self.assertEqual(self.call("admin","ops")["retail"]["items"],[])
