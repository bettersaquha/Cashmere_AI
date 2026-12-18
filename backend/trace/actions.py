import json
from datetime import timedelta
from uuid import uuid4

from django.utils.timezone import now

from .db import Problem, insert, one, rows, event
from .board import REGIONS
from .rollup import is_local
from .read import item_for, METHODS
from .seed import digest, new_review
from .validation import field
from . import production


def visit(s, body):
    item = item_for(s, field(body,"token"))
    key = field(body, "event_id")
    session = digest(field(body, "session"))
    region = body.get("region")
    if not isinstance(region, str) or region not in REGIONS:
        region = None
    # Remember even discarded request keys. A delayed retry must stay discarded
    # after the session window has expired.
    if one("""SELECT 1 FROM idempotency WHERE scope_id=%s AND principal='visitor'
              AND operation='suppressed' AND request_key=%s""", s, key):
        return dict(counted=False, first=False)
    if one("""SELECT 1 FROM visit WHERE scope_id=%s AND (event_key=%s OR
              (item_id=%s AND session_digest=%s AND observed_at > now()-interval '30 seconds'))""",
           s, key, item["id"], session):
        insert("idempotency", scope_id=s, principal="visitor", operation="suppressed",
               request_key=key, body_hash=digest(key), expires_at=now()+timedelta(days=1))
        return dict(counted=False, first=False)
    vid = insert("visit", scope_id=s, item_id=item["id"], event_key=key, observed_at=now(),
                 entry="wx" if body.get("entry") == "wx" else "h5", session_digest=session, region=region)
    first = one("""INSERT INTO first_scan(scope_id,sale_id,visit_id,item_id)
                  SELECT scope_id,id,%s,item_id FROM sale_item WHERE item_id=%s AND state='sold'
                  ON CONFLICT(scope_id,sale_id) DO NOTHING RETURNING id""", vid, item["id"])
    event(s, f"visit:{vid}", "visit", region=region, scans=1, first_scans=int(bool(first)))
    return dict(counted=True, first=bool(first))


def sale(s, token, action, region=None):
    if token != "G-0321":
        raise Problem(403, "仅柜台样衣支持模拟交易")
    item = item_for(s, token, action == "confirm")
    old = one("SELECT id,region FROM sale_item WHERE item_id=%s AND state='sold'", item["id"])
    if action == "confirm" and not old:
        if region is not None and not is_local(region):
            raise Problem(400, "请选择有效的市、区、旗或县，不确定时请留空")
        key = insert("sale_item", region=region, scope_id=s, item_id=item["id"], sold_at=now(), state="sold",
                     order_no=uuid4().hex, channel="demo", line_no="1")
        delta = 1
    elif action == "return" and old:
        region = old["region"]
        key = old["id"]
        insert("sale_return", scope_id=s, sale_id=key, return_key=str(key), returned_at=now())
        rows("UPDATE sale_item SET state='returned' WHERE id=%s", key)
        delta = -1
    else:
        raise Problem(409, "该销售状态已变更")
    rows("UPDATE lot SET remaining=remaining-%s WHERE id=%s", delta, item["lot_id"])
    event(s, f"{action}:{key}", action, sales=delta, region=region)
    return {"sold": delta == 1}


def feedback(s, who, token, stage, body):
    stage = {"first":"first", "year1":"year1", "long":"long_term"}[stage]
    answers = body.get("answers")
    if not isinstance(answers, list) or not 1 <= len(answers) <= 10:
        raise Problem(400, "请填写 1 至 10 条回访内容")
    answers = [field({"回答":x}, "回答", 300) for x in answers]
    sale = one("""SELECT a.id FROM sale_item a JOIN item i ON a.item_id=i.id
                  WHERE a.scope_id=%s AND i.code=%s AND a.state='sold' AND a.buyer_id=%s""", s,token,who)
    if not sale:
        raise Problem(403, "仅可回访自己的已购单件")
    old = one("SELECT id,version,answers FROM feedback WHERE sale_id=%s AND stage=%s", sale["id"],stage)
    if old:
        if json.loads(old["answers"]) == answers:
            return {"saved": True}
        fid = old["id"]
        rev = old["version"] + 1
        rows("UPDATE feedback SET answers=%s,version=%s,updated_at=now() WHERE id=%s",
             json.dumps(answers),rev,fid)
    else:
        fid = insert("feedback", scope_id=s, sale_id=sale["id"], stage=stage, answers=answers,
                     author_id=who, case_state="pending")
        rev = 1
        rows("""INSERT INTO voucher(scope_id,sale_id,code,state) VALUES (%s,%s,%s,'issued')
                ON CONFLICT(scope_id,sale_id) DO NOTHING""", s,sale["id"],"DEMO-" + uuid4().hex[:10])
        event(s, f"feedback:{fid}", "feedback", feedback=1)
    insert("feedback_revision", scope_id=s, feedback_id=fid, revision=rev, answers=answers, editor_id=who)
    return {"saved": True}


def submit(s, who, body, kind):
    key = field(body, "request_id")
    fingerprint = digest(json.dumps(body, sort_keys=True))
    old = one("""SELECT response,body_hash FROM idempotency WHERE scope_id=%s AND principal=%s
                 AND operation=%s AND request_key=%s""",s,str(who),kind,key)
    if old:
        if fingerprint != old["body_hash"]:
            raise Problem(409, "请勿用相同请求号提交不同内容")
        return json.loads(old["response"])
    if kind == "receipts":
        target = production.receipt(s,who,body)
    else:
        lot, description, details = production.prepare(s,who,body)
        target = insert("field_record",scope_id=s,actor_id=who,lot=lot,
                        description=description,details=details)
        new_review(s,"field_record",target,who)
    response = dict(id=str(target),status="pending")
    insert("idempotency",scope_id=s,principal=str(who),operation=kind,request_key=key,
           body_hash=fingerprint,response=response,expires_at=now()+timedelta(days=1))
    return response


def approve(s, who, kind, key, rejection=None):
    if kind == "receipts":
        doc = one("""SELECT r.id,l.source_id,l.purchase_id,l.net FROM receipt r
                     JOIN receipt_line l ON r.id=l.receipt_id WHERE r.scope_id=%s AND r.doc_no=%s
                     AND r.state='submitted'""", s,key)
        target = "receipt"
    else:
        doc = one("SELECT id FROM field_record WHERE scope_id=%s AND id::text=%s AND status='pending'",s,key)
        target = "field_record"
    if not doc:
        raise Problem(409, "单据不存在或已处理")
    review = one("""SELECT id,submitted_by FROM review WHERE scope_id=%s AND target_kind=%s
                    AND target_id=%s AND state='open'""",s,target,doc["id"])
    if not review or review["submitted_by"] == who:
        raise Problem(403, "不能审核自己提交的单据")
    insert("decision",scope_id=s,review_id=review["id"],submitted_by=review["submitted_by"],
           reviewer_id=who,step=1,action="reject" if rejection else "approve",reason=rejection or "演示复核通过")
    if rejection:
        rows("UPDATE review SET state='rejected' WHERE id=%s",review["id"])
        if target=="receipt":
            rows("UPDATE receipt SET state='rejected',updated_at=now() WHERE id=%s",doc["id"])
        else:
            rows("UPDATE field_record SET status='rejected' WHERE id=%s",doc["id"])
        return {"status":"rejected"}
    rows("UPDATE review SET state='approved' WHERE id=%s",review["id"])
    if target == "receipt":
        if not one("""UPDATE lot SET remaining=remaining-%s WHERE id=%s AND remaining>=%s
                      AND release_state='released' RETURNING id""",doc["net"],doc["source_id"],doc["net"]):
            raise Problem(409, "来源已冻结或库存不足")
        rows("UPDATE receipt SET state='confirmed',updated_at=now() WHERE id=%s",doc["id"])
        rows("UPDATE lot SET remaining=qty WHERE id=%s",doc["purchase_id"])
        for side,sign in (("source_id",-1),("purchase_id",1)):
            insert("stock_entry",scope_id=s,lot_id=doc[side],delta=sign*doc["net"],reason="收购确认",
                   source_key=f"{side}:{key}",recorded_by=who)
        event(s, "receipt:"+key, "receipt", kg=float(doc["net"]))
    else:
        production.post_record(s,doc["id"],who)
        rows("UPDATE field_record SET status='approved' WHERE id=%s",doc["id"])
    return {"status":"approved"}


def publication(s, who, token, action):
    item = item_for(s,token,False)
    pause = action == "suspend"
    before, after = ("published","paused") if pause else ("paused","published")
    if item["state"] != before or (not pause and item["release_state"] != "released"):
        raise Problem(409, "请核对批次状态")
    rows("UPDATE publication SET state=%s,version=version+1,updated_at=now() WHERE id=%s",after,item["pub"])
    insert("audit", scope_id=s,actor_id=who,request_id=uuid4().hex,target_kind="publication",
           target_id=item["pub"],operation=action,before_data={"state":before},after_data={"state":after})
    return {"status":"suspended" if pause else "published"}


def close_case(s,who,key,body):
    result = field(body,"result")
    if result not in METHODS:
        raise Problem(400, "请选择处置方式")
    method, release = METHODS[result]
    case = one("""SELECT n.id,n.quantity,t.lot_id FROM ncr n JOIN measurement m ON m.id=n.measurement_id
                  JOIN inspection t ON t.id=m.inspection_id WHERE n.scope_id=%s AND n.code=%s
                  AND n.state='open' AND n.owner_id<>%s""",s,key,who)
    if not case:
        raise Problem(409, "未找到可处置的不合格记录")
    evidence = insert("evidence", scope_id=s,kind="demo",issuer="模拟质管部",visibility="internal",
                      submitted_by=who,summary=key+" 模拟处置凭据 "+result)
    rows("""UPDATE ncr SET method=%s,state='closed',result_evidence_id=%s,closed_by=%s
            WHERE id=%s""",method,evidence,who,case["id"])
    lot = case["lot_id"]
    if release in ("returned","scrapped"):
        rows("UPDATE lot SET remaining=remaining-%s WHERE id=%s",case["quantity"],lot)
        insert("stock_entry",scope_id=s,lot_id=lot,delta=-case["quantity"],reason=result,
               source_key=key,recorded_by=who)
    rows("UPDATE lot SET release_state=%s WHERE id=%s",release,lot)
    rows("UPDATE lot_hold SET lifted_at=now(),lifted_by=%s WHERE lot_id=%s AND source_key=%s",who,lot,key)
    insert("release_log",scope_id=s,lot_id=lot,decision=release,actor_id=who,reason=result)
    return {"status":"closed"}
