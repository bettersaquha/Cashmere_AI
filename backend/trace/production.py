"""Structured field documents. Validation and stock posting share the API transaction."""
import json
from decimal import Decimal
from uuid import uuid4

from django.utils.timezone import now

from .db import Problem, insert, one, rows
from .seed import create_receipt
from .staff import identity
from .validation import business_date, code, field, positive, weight

INPUT_STAGE = {"collector":"抓绒", "factory":"收购", "spinner":"分梳", "garment":"纺纱"}
DOCUMENT = {"herder":"shear", "factory":"process", "spinner":"process", "garment":"finished"}
STEPS = {"factory":("分梳","并批"), "spinner":("纺纱",), "garment":("成衣",)}

# The list and the locked stock check use the same classification. A synthetic
# shear lot created for an external receipt is never an independent source.
MATERIAL_SQL = """
    SELECT l.id,l.code AS lot,l.unit,l.remaining,
           (l.occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
           CASE l.kind
             WHEN 'shear' THEN CASE WHEN EXISTS (
                 SELECT 1 FROM field_record f WHERE f.output_id=l.id AND f.status='approved'
             ) THEN '抓绒' END
             WHEN 'purchase' THEN CASE WHEN EXISTS (
                 SELECT 1 FROM receipt_line x JOIN receipt r ON r.id=x.receipt_id
                 WHERE x.purchase_id=l.id AND r.state<>'rejected'
             ) THEN '收购' END
             WHEN 'process' THEN (
                 SELECT CASE WHEN p.step='并批' THEN '分梳' ELSE p.step END
                 FROM process_line x JOIN process p ON p.id=x.process_id
                 WHERE x.lot_id=l.id AND x.direction='output' AND p.state='confirmed'
                   AND p.step IN ('并批','分梳','纺纱')
             )
           END AS stage,
           CASE WHEN l.release_state<>'released' THEN l.release_state
                WHEN l.quality<>'pass' THEN 'pending'
                WHEN l.remaining<=0 THEN 'exhausted'
                WHEN l.kind='purchase' AND NOT EXISTS (
                    SELECT 1 FROM receipt_line x JOIN receipt r ON r.id=x.receipt_id
                    JOIN inspection i ON i.lot_id=x.purchase_id
                    WHERE x.purchase_id=l.id AND r.state='confirmed' AND i.result='pass'
                ) THEN 'pending'
                ELSE 'available' END AS status
    FROM lot l WHERE l.scope_id=%s AND l.unit='kg'"""


def materials(s, role):
    if role not in INPUT_STAGE:
        return []
    return rows(f"""SELECT lot,unit,remaining::float AS remaining,stage,status
                    FROM ({MATERIAL_SQL}) m WHERE stage=%s ORDER BY id DESC""",s,INPUT_STAGE[role])


def available(s, lot, amount, day, role):
    row = one(MATERIAL_SQL+" AND l.code=%s FOR UPDATE OF l",s,lot)
    if not row or row["stage"] != INPUT_STAGE[role]:
        raise Problem(409, f"{lot} 未登记或批次类型不符，请选择{INPUT_STAGE[role]}批")
    if row["status"] not in ("available","exhausted"):
        raise Problem(409, f"{lot} 未放行，请检查质检或冻结状态")
    if amount > row["remaining"]:
        raise Problem(409, f"{lot} 余量不足，当前可用 {row['remaining']} kg")
    if str(row["day"]) > day:
        raise Problem(400, f"业务日期早于 {lot} 的生产日期")
    return row["id"]


def in_use(s, name, doc):
    return one("""SELECT id FROM lot WHERE scope_id=%s AND code=%s
                  UNION ALL SELECT id FROM process WHERE scope_id=%s AND code=%s
                  UNION ALL SELECT id FROM field_record WHERE scope_id=%s AND details IS NOT NULL AND status<>'rejected'
                      AND id IS DISTINCT FROM %s AND (lot=%s OR details->>'order'=%s) LIMIT 1""",
               s,name,s,name,s,doc,name,name)


def receipt(s, who, body):
    gross, tare = weight(body.get("gross")), weight(body.get("tare"))
    if gross <= tare:
        raise Problem(400, "毛重必须大于皮重")
    source = field(body,"source")
    handover = proof = upstream = None
    at = now()
    if any(key in body for key in ("operator", "date", "proof", "source_lot")):
        handover = field(body, "operator")
        proof = field(body, "proof")
        at = business_date(body)
        if body.get("source_lot"):
            if code(body,"source_lot") != source:
                raise Problem(400, "来源批号与交接记录不一致")
            upstream = available(s,source,gross-tare,at,"collector")
    if upstream is None and one("""SELECT id FROM lot WHERE scope_id=%s AND code=%s
                           UNION ALL SELECT id FROM field_record WHERE scope_id=%s
                           AND details IS NOT NULL AND status<>'rejected' AND lot=%s LIMIT 1""",s,source,s,source):
        raise Problem(409, "该批号已登记，请从已审核的抓绒批中选择")
    suffix = uuid4().hex[:10].upper()
    doc = "SG-" + suffix
    site = insert("site",scope_id=s,code="S-"+suffix,name=field(body,"site"))
    create_receipt(s,site,who,doc,"GZ-"+suffix,gross,tare,at,source_id=upstream)
    rows("""UPDATE receipt SET source_label=%s,handover_name=%s,proof=%s
            WHERE scope_id=%s AND doc_no=%s""",source,handover,proof,s,doc)
    return doc


def check_herd(s, who, data):
    herd = one("""SELECT h.id,f.owner_id,t.name FROM herd h JOIN farm f ON f.id=h.farm_id
                  JOIN site t ON t.id=f.site_id WHERE h.scope_id=%s AND h.code=%s""",s,data["herd"])
    if herd and (herd["owner_id"] != who or herd["name"] != data["site"]):
        raise Problem(409,"该羊群编号已归属其他牧场，请核实来源")
    return herd


def prepare(s, who, body):
    lot,description,data,_ = validate_record(s,who,body)
    return lot,description,data


def validate_record(s, who, body, doc=None):
    account = one("""SELECT u.id FROM actor a JOIN scope sc ON sc.id=a.scope_id
                  JOIN staff_account u ON sc.company_id=u.company_id AND u.subject_key=a.subject_key
                  WHERE a.scope_id=%s AND a.id=%s AND a.channel='staff'""",s,who)
    if not account:
        raise Problem(403,"未找到报工账号")
    _,profile = identity(s,account["id"])
    role = profile["role"]
    input_ids = {}
    if "details" not in body:
        if role != "factory":
            raise Problem(403,"仅工厂岗位可以提交简易报工")
        return field(body,"lot"), field(body,"description",500), None, input_ids
    d = body["details"]
    if not isinstance(d,dict):
        raise Problem(400, "请填写生产单据")
    lot, kind = code(body,"lot"), field(d,"kind")
    if kind != DOCUMENT.get(role):
        raise Problem(403,"岗位与单据类型不符")
    if kind!="shear" and field(d,"step") not in STEPS[role]:
        raise Problem(403,"岗位与生产工序不符")
    data = dict(kind=kind,site=field(d,"site"),date=business_date(d))
    if kind=="shear":
        data.update(herd=field(d,"herd"),proof=field(d,"proof"),weight=str(positive(d.get("weight"))))
        check_herd(s,who,data)
        if d.get("remark"):
            data["remark"] = field(d,"remark",200)
        summary = [data["herd"],data["weight"]+" kg","凭证 "+data["proof"],data.get("remark","")]
    else:
        data.update(order=code(d,"order"),team=field(d,"team"),step=field(d,"step"))
        raw = d.get("inputs")
        if not isinstance(raw,list) or not 1 <= len(raw) <= 50:
            raise Problem(400,"请录入 1 至 50 个投入批次")
        seen = {lot, data["order"]}
        if len(seen) != 2:
            raise Problem(400,"工单号与产出批号不能相同")
        inputs = []
        total = Decimal(0)
        for part in raw:
            if not isinstance(part,dict):
                raise Problem(400,"投入明细有误")
            upstream = code(part,"lot")
            if upstream in seen:
                raise Problem(400,"投入、工单和产出批号不可重复")
            seen.add(upstream)
            amount = positive(part.get("amount"))
            input_ids[upstream] = available(s,upstream,amount,data["date"],role)
            inputs.append(dict(lot=upstream,amount=str(amount)))
            total += amount
        data["inputs"] = inputs
        qty = positive(d.get("qty"))
        summary = [data["step"],data["order"],data["team"],
                   "投入 " + "、".join(f"{x['lot']} {x['amount']} kg" for x in inputs)]
        if kind=="process":
            if data["step"]=="并批" and len(inputs)<2:
                raise Problem(400,"请核对加工工序和投入批数")
            if role=="spinner":
                data.update(yarn_count=field(d,"yarn_count"),plies=field(d,"plies"),color=field(d,"color"))
                summary.extend(["纱支 "+data["yarn_count"],"股数 "+data["plies"],"色号 "+data["color"]])
            loss = weight(d.get("loss"))
            if total != qty+loss:
                raise Problem(400,"投入重量必须等于产出重量与损耗之和")
            data.update(loss=str(loss),qty=str(qty))
            summary.extend([f"产出 {qty} kg",f"损耗 {loss} kg"])
        else:
            if qty!=int(qty) or qty>200:
                raise Problem(400,"成衣数量应为 1 至 200 的整数")
            data.update(qty=int(qty),style=field(d,"style"),color=field(d,"color"),size=field(d,"size"))
            if d.get("weaving","") != "":
                data["weaving"] = field(d,"weaving",200)
                summary.append("织造 "+data["weaving"])
            summary.extend([data["style"],data["color"],data["size"],f"{int(qty)} 件"])
        if in_use(s,data["order"],doc):
            raise Problem(409,"工单号已存在")
    if in_use(s,lot,doc):
        raise Problem(409,"产出批号已存在")
    return lot," · ".join(filter(None,[data["site"],*summary])),data,input_ids


def post_record(s, doc, reviewer):
    """Create the approved batch, transformations and ledger entries together."""
    row = one("SELECT actor_id,lot,details FROM field_record WHERE scope_id=%s AND id=%s FOR UPDATE",s,doc)
    if not row["details"]:
        return  # Legacy note
    author = row["actor_id"]
    body = dict(lot=row["lot"],details=json.loads(row["details"]))
    try:
        lot,_,d,input_ids = validate_record(s,author,body,doc)
    except Problem as error:
        raise Problem(409,f"{error.detail}，请退回重录") from error
    kind = d["kind"]
    finished = kind=="finished"
    qty = Decimal(d["weight"] if kind=="shear" else d["qty"])
    key = f"field:{doc}"
    site = one("SELECT id FROM site WHERE scope_id=%s AND name=%s AND NOT is_store ORDER BY id LIMIT 1",
               s,d["site"])
    sid = site["id"] if site else insert("site",scope_id=s,code=key,name=d["site"])
    herd_id = None
    if kind=="shear":
        farm = one("SELECT id FROM farm WHERE scope_id=%s AND site_id=%s AND owner_id=%s",s,sid,author)
        fid = farm["id"] if farm else insert("farm",scope_id=s,site_id=sid,owner_id=author,
                                           code=key,display_name=d["site"])
        herd = check_herd(s,author,d)
        herd_id = herd["id"] if herd else insert("herd",scope_id=s,farm_id=fid,code=d["herd"])
    output = insert("lot",scope_id=s,site_id=sid,code=lot,kind=kind,occurred_at=d["date"],
                    herd_id=herd_id,qty=qty,remaining=qty,unit="pc" if finished else "kg",
                    release_state="pending" if finished else "released",
                    quality="pending" if finished else "pass")
    if kind=="shear":
        # The submitted reference alone is not an approved geographical statement.
        insert("lot_claim",scope_id=s,lot_id=output,field_code="origin",state="unknown")
    else:
        order = insert("process",scope_id=s,code=d["order"],site_id=sid,step=d["step"],
                       operator_id=author,occurred_at=d["date"],state="confirmed",
                       measure="work_order" if finished else "mass",loss_kg=d.get("loss"))
        for part in d["inputs"]:
            amount = Decimal(part["amount"])
            upstream = input_ids[part["lot"]]
            rows("UPDATE lot SET remaining=remaining-%s,version=version+1,updated_at=now() WHERE id=%s",
                 amount,upstream)
            insert("stock_entry",scope_id=s,lot_id=upstream,delta=-amount,reason="工单投料",
                   source_key=f"{key}:input:{upstream}",recorded_by=reviewer)
            insert("process_line",scope_id=s,process_id=order,lot_id=upstream,direction="input",amount=amount)
        insert("process_line",scope_id=s,process_id=order,lot_id=output,direction="output",amount=qty)
    if finished:
        # No item_code or publication until a separate release workflow authorizes it.
        for index in range(1,int(qty)+1):
            insert("item",scope_id=s,lot_id=output,code=f"XY-{lot}-{index:03d}",sku=d["style"],
                   description=" · ".join([d["style"],d["color"],d["size"]]))
    insert("stock_entry",scope_id=s,lot_id=output,delta=qty,reason="抓绒登记" if kind=="shear" else "工单产出",
           source_key=key+":output",recorded_by=reviewer)
    rows("UPDATE field_record SET output_id=%s WHERE id=%s",output,doc)
