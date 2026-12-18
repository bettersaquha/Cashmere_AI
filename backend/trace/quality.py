"""Single demo scale. No inference about national standards or real fibre quality."""
import json
import re
from datetime import timedelta
from decimal import Decimal
from django.utils.timezone import now
from .db import rows, one, Problem, insert
from .seed import new_review, digest


def inspections(s):
    return rows("""SELECT l.code AS lot,l.kind,
                       EXISTS(SELECT 1 FROM publication p WHERE p.lot_id=l.id) AS published,
                       CASE WHEN i.result='testing' THEN 'missing' ELSE l.quality END AS status,
                       m.actual::float AS value,q.report_no AS report,
                       l.quality IN ('pending','testing') AND l.release_state='pending' AS can_test
                   FROM lot l LEFT JOIN inspection i ON l.id=i.lot_id
                   LEFT JOIN LATERAL (
                     SELECT actual FROM measurement WHERE inspection_id=i.id
                     ORDER BY repeat_no DESC LIMIT 1
                   ) m ON true
                   LEFT JOIN report_scope rs ON rs.inspection_id=i.id
                   LEFT JOIN qc_report q ON q.id=rs.report_id AND q.state='signed'
                   WHERE l.scope_id=%s AND (i.id IS NOT NULL OR
                      (l.quality='pending' AND EXISTS (
                         SELECT 1 FROM receipt_line x JOIN receipt r ON r.id=x.receipt_id
                         WHERE x.purchase_id=l.id AND r.state='confirmed')) OR
                      (l.kind='finished' AND l.quality='pending' AND EXISTS (
                         SELECT 1 FROM field_record f WHERE f.output_id=l.id AND f.status='approved')))
                   ORDER BY l.id DESC""",s)


def measure(s, who, body, lot):
    target = one("""SELECT l.id,l.qty,l.kind,coalesce(r.operator_id,f.actor_id) AS operator_id
                    FROM lot l LEFT JOIN receipt_line x ON x.purchase_id=l.id
                    LEFT JOIN receipt r ON r.id=x.receipt_id
                    LEFT JOIN field_record f ON f.output_id=l.id AND f.status='approved'
                    WHERE l.scope_id=%s AND l.code=%s AND l.quality IN ('pending','testing')
                    AND l.release_state='pending' AND ((l.kind='purchase' AND r.state='confirmed')
                     OR (l.kind='finished' AND f.id IS NOT NULL))""",s,lot)
    if not target:
        raise Problem(409,"仅可检验已审核且待检的收购批或成衣批")
    if "value" not in body:
        raise Problem(400,"请提交实测值或空字符串")
    raw = "" if body["value"] is None else str(body["value"]).strip()
    if raw and not re.fullmatch(r"-?[0-9]{1,8}(?:\.[0-9]{1,8})?",raw):
        raise Problem(400,"演示评分应为数字或空值，最多 8 位小数")
    value = Decimal(raw) if raw else None
    rule = one("""SELECT id,rules FROM rule_set WHERE scope_id=%s AND stage=%s
                  AND code IN ('DEMO-01-SG-03','DEMO-01-C-09')""",s,target["kind"])
    task = one("SELECT id,rule_snapshot FROM inspection WHERE lot_id=%s",target["id"])
    if task:
        tid, scale = task["id"], json.loads(task["rule_snapshot"])
    else:
        scale = json.loads(rule["rules"])
        tid = insert("inspection",scope_id=s,task_no="Q-"+lot,lot_id=target["id"],rule_id=rule["id"],
                     sample_no="S-"+lot,sampled_at=now(),inspector_id=who,rule_snapshot=scale,result="testing")
    state = "testing" if value is None else (
        "review" if scale["minimum"] <= value <= scale["maximum"] else "fail")
    repeat = one("SELECT count(*)+1 AS n FROM measurement WHERE inspection_id=%s",tid)["n"]
    auto = {"testing":"missing", "review":"pass", "fail":"fail"}[state]
    mid = insert("measurement",scope_id=s,inspection_id=tid,metric=scale["name"],repeat_no=repeat,
                 raw_value=raw,actual=value,unit=scale["unit"],method=scale["version"],auto_result=auto)
    rows("UPDATE inspection SET result=%s WHERE id=%s",state,tid)
    rows("UPDATE lot SET quality=%s, release_state=%s WHERE id=%s",state,
         "frozen" if state=="fail" else "pending",target["id"])
    if state=="review":
        new_review(s,"inspection",tid,who)
    if state=="fail":
        code = ("NCR-FIN-" if target["kind"]=="finished" else "NCR-")+lot
        reason = f"演示评分 {raw}，超出 {scale['minimum']}–{scale['maximum']} 区间"
        insert("lot_hold",scope_id=s,lot_id=target["id"],source_key=code,reason=reason)
        insert("ncr",scope_id=s,code=code,measurement_id=mid,owner_id=target["operator_id"],
               quantity=target["qty"],due_at=now()+timedelta(days=7),reason=reason,state="open")
    return {"status": "missing" if state=="testing" else state}


def sign(s,who,lot):
    doc = one("""SELECT i.id,i.lot_id,i.inspector_id,r.id AS review,l.kind FROM lot l
                 JOIN inspection i ON i.lot_id=l.id JOIN review r ON r.target_id=i.id
                 AND r.scope_id=l.scope_id AND r.target_kind='inspection'
                 WHERE l.scope_id=%s AND l.code=%s AND i.result='review' AND r.state='open'
                 AND l.release_state='pending' AND i.inspector_id<>%s""",s,lot,who)
    if not doc:
        raise Problem(409,"未找到可复核的检验任务")
    insert("decision",scope_id=s,review_id=doc["review"],submitted_by=doc["inspector_id"],
           reviewer_id=who,step=1,action="approve",reason="复核演示评分")
    rows("UPDATE review SET state='approved' WHERE id=%s",doc["review"])
    rows("UPDATE inspection SET result='pass' WHERE id=%s",doc["id"])
    rows("UPDATE lot SET quality='pass',release_state='released' WHERE id=%s",doc["lot_id"])
    stage = "成衣" if doc["kind"]=="finished" else "收购"
    proof = insert("evidence",scope_id=s,kind="demo",issuer="模拟自检室",visibility="internal",
                   summary=stage+"批自检，仅供演示",submitted_by=doc["inspector_id"])
    number = ("DEMO-QC-FIN-" if doc["kind"]=="finished" else "DEMO-QC-")+lot+"-R1"
    report = insert("qc_report",scope_id=s,report_no=number,revision=1,issuer_type="demo",
                    evidence_id=proof,state="signed",signed_by=who,signed_at=now())
    insert("report_scope",scope_id=s,report_id=report,inspection_id=doc["id"],lot_id=doc["lot_id"])
    insert("release_log",scope_id=s,lot_id=doc["lot_id"],decision="released",actor_id=who,
           reason=stage+"检验复核",approval_key=number)
    return {"status":"pass","report":number}


def publish(s, who, body, lot):
    """Explicit authorization to publish one finished batch and its signed demo report."""
    from .read import ancestors, genealogy
    from uuid import uuid4

    target = one("""SELECT l.id,q.id AS report,q.evidence_id FROM lot l
                    JOIN field_record f ON f.output_id=l.id AND f.status='approved'
                    JOIN inspection t ON t.lot_id=l.id AND t.result='pass'
                    JOIN report_scope rs ON rs.inspection_id=t.id AND rs.lot_id=l.id
                    JOIN qc_report q ON q.id=rs.report_id AND q.state='signed'
                    WHERE l.scope_id=%s AND l.code=%s AND l.kind='finished'
                    AND l.quality='pass' AND l.release_state='released'
                    AND NOT EXISTS(SELECT 1 FROM publication p WHERE p.lot_id=l.id)
                    FOR UPDATE OF l""",s,lot)
    if not target:
        raise Problem(409,"仅能发布已复核放行、尚未发布的成衣批")
    items = rows("SELECT id,code FROM item WHERE scope_id=%s AND lot_id=%s",s,target["id"])
    if not items:
        raise Problem(409,"本批没有可发布的成衣")
    graph = genealogy(s)
    sources = [graph[c] for c in ancestors(graph,lot) if graph[c]["stage"]=="抓绒"]
    places = [r["place"] for r in sources if r["place"] and r["place"]!="产区未确认"]
    origin = dict(input_lots=len(sources), declared=sorted(set(places)),
                  unknown_lots=len(sources)-len(places))
    pub = insert("publication",scope_id=s,lot_id=target["id"],revision=1,state="published",
                 public_data={"origin":origin},manifest_key=lot,published_at=now())
    rows("UPDATE evidence SET visibility='approved' WHERE id=%s",target["evidence_id"])
    insert("publication_report",scope_id=s,publication_id=pub,report_id=target["report"])
    for item in items:
        value = digest(item["code"])
        insert("item_code",scope_id=s,item_id=item["id"],token_hash=value,short_hash=value,state="active")
    rows("UPDATE item SET stock_state='warehouse' WHERE scope_id=%s AND lot_id=%s",s,target["id"])
    insert("audit",scope_id=s,actor_id=who,request_id=uuid4().hex,target_kind="publication",
           target_id=pub,operation="publish",after_data={"state":"published","report":target["report"]})
    return {"status":"published","count":len(items)}
