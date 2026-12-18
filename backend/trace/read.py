import json
from functools import lru_cache
from graphlib import TopologicalSorter
from django.utils.timezone import localdate

from . import board
from .quality import inspections
from .db import one, rows, Problem
from .seed import digest

METHODS = {"退货": ("return", "returned"), "报废": ("scrap", "scrapped"),
           "降级": ("downgrade", "restricted"), "让步": ("concession", "restricted")}


def item_for(s, token, must_publish=True):
    row = one("""SELECT i.id,i.description AS style,l.code AS lot,l.id AS lot_id,p.id AS pub,
                        p.state,p.version,p.public_data,l.release_state
                 FROM item_code c JOIN item i ON c.item_id=i.id JOIN lot l ON l.id=i.lot_id
                 JOIN publication p ON p.lot_id=l.id
                 WHERE c.scope_id=%s AND c.token_hash=%s AND c.state='active'
                 ORDER BY p.revision DESC LIMIT 1""", s, digest(token))
    if not row:
        raise Problem(404, "找不到这件样衣，请核对吊牌编号")
    if must_publish and (row["state"] != "published" or row["release_state"] != "released"):
        raise Problem(410, "本批次已暂停展示，请联系门店")
    return row


def genealogy(s):
    # Follow confirmed receipt and process lines only. Include the process number between
    # consumed and produced lots so the work order is visible on both branches.
    nodes = {}
    for row in rows("""SELECT l.code,l.kind,l.occurred_at,h.code AS herd,c.claim_value
                       FROM lot l LEFT JOIN herd h ON h.id=l.herd_id
                       LEFT JOIN lot_claim c ON c.lot_id=l.id AND c.field_code='origin'
                        AND c.state='approved' WHERE l.scope_id=%s
                        AND NOT EXISTS (SELECT 1 FROM receipt_line x JOIN receipt r ON r.id=x.receipt_id
                                        WHERE x.purchase_id=l.id AND r.state='rejected')
                        ORDER BY l.id""", s):
        kind = row["kind"]
        stage = {"shear":"抓绒", "purchase":"收购", "process":"加工", "finished":"成衣"}[kind]
        # Publication summaries count only evidenced places, never fallback text.
        place = row["claim_value"] or ""
        nodes[row["code"]] = dict(lot=row["code"], date=str(localdate(row["occurred_at"])),
            stage=stage, source=row["herd"] or "", place=place, parents=[],
            description=("模拟供应商声明，仅覆盖该批" if row["claim_value"] else
                         "尚无产区声明" if kind == "shear" else "模拟" + stage + "记录"))
    for line in rows("""SELECT a.code AS a,b.code AS b FROM receipt_line x
                        JOIN receipt r ON r.id=x.receipt_id JOIN lot a ON a.id=x.source_id
                        JOIN lot b ON b.id=x.purchase_id WHERE x.scope_id=%s AND r.state='confirmed'
                        ORDER BY x.id""", s):
        nodes[line["b"]]["parents"].append(line["a"])
    for line in rows("""SELECT p.code,p.step,p.occurred_at,p.loss_kg,l.code AS lot,x.direction
                        FROM process_line x JOIN process p ON p.id=x.process_id JOIN lot l ON l.id=x.lot_id
                        WHERE x.scope_id=%s AND p.state='confirmed' ORDER BY x.id""", s):
        code, lot = line["code"], line["lot"]
        desc = "模拟工单关联"
        if line["loss_kg"] is not None:
            desc = f"工单模拟损耗 {float(line['loss_kg'])} kg。投入比例不等于纤维含量"
        nodes.setdefault(code, dict(lot=code, date=str(localdate(line["occurred_at"])),
                                    stage=line["step"], description=desc, source="", place="", parents=[]))
        child, parent = (code, lot) if line["direction"] == "input" else (lot, code)
        nodes[child]["parents"].append(parent)
    return nodes


def ancestors(nodes, root):
    seen = set()
    stack = [root]
    while stack:
        lot = stack.pop()
        if lot not in seen:
            seen.add(lot)
            stack.extend(nodes[lot]["parents"])
    return seen


@lru_cache(maxsize=128)
def published_steps(s, lot, version):
    nodes = genealogy(s)
    # A work order and its input/output lots may share a business date.
    # Stable date sorting preserves dependency order within that date.
    lineage = {k:nodes[k]["parents"] for k in sorted(ancestors(nodes,lot))}
    sequence = TopologicalSorter(lineage).static_order()
    return sorted((nodes[k] for k in sequence),key=lambda row:row["date"])


def public(scope, token, report=None):
    s = scope["id"]
    item = item_for(s, token)
    docs = rows("""SELECT q.report_no AS id,q.signed_at,r.inspection_id,t.rule_snapshot,t.result
                   FROM publication_report x JOIN qc_report q ON q.id=x.report_id
                   JOIN evidence e ON e.id=q.evidence_id JOIN report_scope r ON r.report_id=q.id
                   JOIN inspection t ON t.id=r.inspection_id
                   WHERE x.publication_id=%s AND r.lot_id=%s AND q.state='signed'
                   AND e.visibility='approved' AND t.result='pass'""", item["pub"], item["lot_id"])
    common = dict(round=scope["round"], dataset="demo")
    def summary(d):
        return dict(id=d["id"], scope=item["lot"] + " 成品批抽样", type="企业自检样例")
    if report:
        for d in docs:
            if d["id"] == report:
                rule = json.loads(d["rule_snapshot"])
                items = rows("""SELECT DISTINCT ON (metric) metric AS name,actual::float AS value,unit,auto_result='pass' AS passed
                                FROM measurement WHERE inspection_id=%s AND auto_result<>'missing'
                                ORDER BY metric,repeat_no DESC,id DESC""", d["inspection_id"])
                for measurement in items:
                    measurement["standard"] = f"{rule['version']} · {rule['minimum']}–{rule['maximum']}"
                return dict(**common, **summary(d), items=items, date=str(localdate(d["signed_at"])),
                            conclusion="符合模拟规则，仅代表本批次抽样")
        raise Problem(404, "该报告不可用")
    return dict(**common, display_code=token, finished_lot=item["lot"], style=item["style"],
                steps=published_steps(s, item["lot"], item["version"]),
                reports=[summary(d) for d in docs], version=item["version"], status="published",
                **json.loads(item["public_data"]))


def receipts(s, who=None):
    return rows("""SELECT r.doc_no AS id,coalesce(r.source_label,l.code) AS source,t.name AS site,x.gross::float,
                  r.handover_name AS operator,r.proof,coalesce(u.display_name,a.subject_key) AS handler,
                  (SELECT d.reason FROM decision d JOIN review v ON v.id=d.review_id
                   WHERE v.target_kind='receipt' AND v.target_id=r.id AND d.action='reject' LIMIT 1) AS reason,
                  x.tare::float,x.net::float,
                  CASE WHEN r.state='rejected' THEN 'rejected'
                  WHEN p.release_state IN ('frozen','returned','restricted','scrapped') THEN p.release_state
                  WHEN r.state='confirmed' THEN 'approved'
                  ELSE 'pending' END AS status, (r.received_at AT TIME ZONE 'Asia/Shanghai')::date AS date
                  FROM receipt r JOIN receipt_line x ON x.receipt_id=r.id JOIN lot l ON l.id=x.source_id
                  JOIN lot p ON p.id=x.purchase_id JOIN site t ON t.id=r.site_id
                  JOIN actor a ON a.id=r.operator_id JOIN scope sc ON sc.id=r.scope_id
                  LEFT JOIN staff_account u ON u.company_id=sc.company_id AND u.subject_key=a.subject_key
                  WHERE r.scope_id=%s AND (%s::bigint IS NULL OR r.operator_id=%s)
                  ORDER BY r.id DESC""", s,who,who)


def records(s, role=None, who=None):
    if role == "collector":
        return [dict(id=r["id"],lot=r["id"],role=role,status=r["status"],date=r["date"],items=[],
                     step="收购",operator=r["handler"],site=r["site"],
                     reason=r["reason"],kind="receipt",
                     description=" · ".join(filter(None,[r["site"],r["source"],f"{r['net']} kg",
                                                        r["operator"],r["proof"]]))) for r in receipts(s,who)]
    return rows("""SELECT f.id::text,f.lot,coalesce(u.role_code,a.subject_key) AS role,f.description,f.status,
                   coalesce(f.details->>'kind','note') AS kind,f.details->>'order' AS "order",
                   coalesce(f.details->>'step',CASE WHEN f.details->>'kind'='shear'
                            THEN '抓绒' ELSE '历史记录' END) AS step,
                   coalesce(u.display_name,a.subject_key) AS operator,
                   coalesce(f.details->>'site','') AS site,
                   (SELECT d.reason FROM decision d JOIN review v ON v.id=d.review_id
                    WHERE v.target_kind='field_record' AND v.target_id=f.id AND d.action='reject' LIMIT 1) AS reason,
                   ARRAY(SELECT code FROM item WHERE lot_id=f.output_id ORDER BY id) AS items,
                   COALESCE((f.details->>'date')::date,(f.created_at AT TIME ZONE 'Asia/Shanghai')::date) AS date
                   FROM field_record f JOIN actor a ON a.id=f.actor_id
                   JOIN scope sc ON sc.id=f.scope_id
                   LEFT JOIN staff_account u ON u.company_id=sc.company_id AND u.subject_key=a.subject_key
                   WHERE f.scope_id=%s AND (%s::bigint IS NULL OR f.actor_id=%s)
                   ORDER BY f.id DESC""", s,who,who)


def operations(scope):
    from . import retail, staff

    s = scope["id"]
    pubs = rows("""SELECT i.code AS token,i.description AS style,l.code AS lot,p.version,
                  CASE WHEN p.state='published' THEN 'published' ELSE 'suspended' END AS status,
                  EXISTS(SELECT 1 FROM sale_item a WHERE a.item_id=i.id AND a.state='sold') AS sold
                  FROM item i JOIN lot l ON i.lot_id=l.id JOIN publication p ON p.lot_id=l.id
                  WHERE i.scope_id=%s ORDER BY i.code""", s)
    fb = rows("""SELECT f.id,f.stage,i.code AS token,l.code AS lot,f.answers,
                 (f.updated_at AT TIME ZONE 'Asia/Shanghai')::date AS date
                 FROM feedback f JOIN sale_item a ON a.id=f.sale_id JOIN item i ON i.id=a.item_id
                 JOIN lot l ON i.lot_id=l.id WHERE f.scope_id=%s ORDER BY f.id DESC""", s)
    graph = genealogy(s)
    for node in graph.values():
        node["feedback_count"] = 0
    for row in fb:
        row["answers"] = json.loads(row["answers"])
        for k in ancestors(graph, row["lot"]):
            graph[k]["feedback_count"] += 1
    cases = rows("""SELECT n.code AS id,l.code AS lot,n.reason,n.state AS status,n.method
                    FROM ncr n JOIN measurement m ON m.id=n.measurement_id
                    JOIN inspection t ON t.id=m.inspection_id JOIN lot l ON t.lot_id=l.id
                    WHERE n.scope_id=%s""", s)
    for case in cases:
        case["result"] = next((k for k,v in METHODS.items() if v[0]==case["method"]), "")
    return dict(round=scope["round"],dataset="demo",metrics=board.snapshot(scope, for_ops=True),
                receipts=receipts(s),records=records(s),publications=pubs,feedback=fb,ncr=cases,
                lots=list(graph.values()), inspections=inspections(s),
                retail=retail.overview(s),staff=staff.directory(s))
