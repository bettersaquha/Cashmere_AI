from django.test import TestCase

from trace.db import active, rows
from trace.seed import seed


class StaffAccess(TestCase):
    @classmethod
    def setUpTestData(cls):
        seed()

    def call(self, path, token=None, body=None, role=None, status=200):
        headers = {}
        if token:
            headers["HTTP_AUTHORIZATION"] = "Bearer " + token
        if role:
            headers["HTTP_X_DEMO_ROLE"] = role
        url = "/api/v1/" + path
        if body is None:
            response = self.client.get(url, **headers)
        else:
            response = self.client.post(url, body, content_type="application/json", **headers)
        self.assertEqual(response.status_code,status,response.content[:180])
        return response.json()

    def account(self, role, key=None):
        from trace.staff import issue
        code = issue(key or role,role,"测试人员","测试站点")
        return self.call("staff/login",body={"code":code})

    def test_legacy_headers_never_authorize_production(self):
        self.call("records?role=factory",role="factory",status=401)
        self.call("receipts",role="collector",body={"round":1},status=401)
        self.call("staff/login",body={"code":"herder","role":"herder"},status=401)
        self.call("receipts/SG-04/approve",role="reviewer",body={"round":1},status=403)

    def test_role_from_server_only(self):
        token = self.account("herder")["token"]
        me = self.call("records?role=factory",token)
        self.assertEqual(me["profile"]["role"],"herder")
        self.assertEqual(me["materials"],[])
        self.call("records",token,role="factory",status=403)
        self.call("receipts",token,{"round":1,"role":"collector"},status=403)
        self.call("records",token,{"round":1,"lot":"X","request_id":"X","details":{"kind":"finished"}},status=403)
        self.call("records",token,{"round":1,"lot":"X","request_id":"X","description":"工厂简易报工"},status=403)
        self.call("ops",token,role="admin",status=403)
        self.call("receipts/SG-04/approve",token,{"round":1},role="reviewer",status=403)
        self.call("records",self.account("collector")["token"],{"round":1},status=403)
        self.call("receipts",self.account("factory")["token"],{"round":1},status=403)

    def test_personal_records_are_not_shared_by_role(self):
        a = self.account("factory")
        b = self.account("factory","worker-two")
        self.assertNotEqual(a["profile"]["id"],b["profile"]["id"])
        for session in (a,b):
            token = session["token"]
            self.call("records",token,dict(round=1,lot="D-A",request_id="same",description="报工"))
        self.assertEqual(len(self.call("records",a["token"])["records"]),1)
        self.assertEqual(len(self.call("records",b["token"])["records"]),1)
        self.assertNotEqual(self.call("records",a["token"])["records"][0]["id"],
                            self.call("records",b["token"])["records"][0]["id"])
        collector = self.account("collector","worker-collector-two")
        self.assertEqual(self.call("records",collector["token"])["records"],[])

    def test_revocation_and_logout(self):
        token = self.account("factory")["token"]
        self.call("staff/logout",token,{})
        self.call("records",token,status=401)
        token = self.account("herder")["token"]
        rows("UPDATE actor SET enabled=false WHERE subject_key='herder'")
        self.call("records",token,status=403)
        token = self.account("collector")["token"]
        rows("UPDATE grant_role SET valid_to=now()+interval '1 second', valid_from=now()-interval '1 day' WHERE role_code='collector'")
        rows("UPDATE grant_role SET valid_to=now()-interval '1 hour' WHERE role_code='collector'")
        self.call("records",token,status=403)

    def test_rotation_and_round_change(self):
        a = self.account("factory","worker-new")
        b = self.account("factory","worker-new")
        self.call("records",a["token"],status=401)
        seed(reset=True)
        new = self.call("records",b["token"])
        self.assertEqual(new["profile"],b["profile"])
        self.assertEqual(new["round"],active()["round"])
        self.call("records",b["token"],dict(round=1,lot="D",request_id="old",description="旧单"),status=409)
