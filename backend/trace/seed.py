"""One independent demo round. Historical documents do not emit today's events."""
from datetime import timedelta
from hashlib import sha256
from django.db import transaction
from django.utils.timezone import now

from .board import init_board
from .staff import bind_accounts
from .db import active, one, insert, rows


def digest(value):
    return sha256(value.encode()).hexdigest()


WARDROBE = (
    ("G-0517", "C-17", "高领羊绒衫", "2025-10-17", "2025-12-16"),
    ("S-0168", "C-12", "流苏羊绒围巾", "2024-10-12", "2024-12-18"),
    ("G-0635", "C-35", "V 领羊绒开衫", "2026-09-18", "2026-10-18"),
)


def seed_wardrobe(s):
    """Backfill historical demo purchases under the round lock, without new sales events."""
    site = one("SELECT id FROM site WHERE scope_id=%s AND code='S01'", s)["id"]
    buyer = one("SELECT id FROM actor WHERE scope_id=%s AND subject_key='customer'", s)["id"]
    for token, batch, style, finished, sold in WARDROBE:
        if one("SELECT id FROM item WHERE scope_id=%s AND code=%s", s, token):
            continue  # Never replace an existing buyer or revive a returned order.
        lot = insert("lot", scope_id=s, site_id=site, code=batch, kind="finished",
                     occurred_at=finished, qty=1, remaining=0, unit="pc",
                     release_state="released", quality="pass")
        item = insert("item", scope_id=s, lot_id=lot, code=token, sku=batch, description=style)
        insert("item_code", scope_id=s, item_id=item, token_hash=digest(token),
               short_hash=digest(token), state="active")
        insert("publication", scope_id=s, lot_id=lot, revision=1, state="published",
               public_data={"origin": dict(declared=[], input_lots=0, unknown_lots=0)},
               manifest_key=batch, published_at=finished)
        insert("sale_item", scope_id=s, item_id=item, buyer_id=buyer, sold_at=sold,
               state="sold", order_no="DEMO-"+token, line_no="1", channel="demo")


def create_receipt(s, site, operator, doc, source, gross, tare, at, state="submitted", source_id=None):
    net = gross - tare
    pending = state == "submitted"
    common = dict(scope_id=s, site_id=site, occurred_at=at, unit="kg", qty=net)
    shear = source_id or insert("lot", code=source, kind="shear", remaining=net if pending else 0,
                   release_state="released", quality="pass", **common)
    purchase = insert("lot", code=doc, kind="purchase", remaining=0,
                      release_state="pending" if pending else "released",
                      quality="pending" if pending else "pass", **common)
    rid = insert("receipt", scope_id=s, site_id=site, operator_id=operator, doc_no=doc,
                 received_at=at, state=state)
    insert("receipt_line", scope_id=s, receipt_id=rid, line_no=1, source_id=shear,
           purchase_id=purchase, gross=gross, tare=tare)
    if pending:
        new_review(s, "receipt", rid, operator)
    return shear, purchase


def new_review(s, kind, target, author):
    insert("review", scope_id=s, target_kind=kind, target_id=target, target_version=1,
           step_count=1, submitted_by=author, state="open")


@transaction.atomic
def seed(reset=False):
    current = active("FOR UPDATE OF s")
    if current and not reset:
        seed_wardrobe(current["id"])
        return current
    if current:
        rows("UPDATE scope SET active=false WHERE id=%s", current["id"])
    company = one("""INSERT INTO company(code,name) VALUES ('XY-DEMO','芯元织造演示企业')
                  ON CONFLICT(code) DO UPDATE SET name=excluded.name RETURNING id""")["id"]
    number = current["round"] + 1 if current else 1
    s = insert("scope", company_id=company, dataset="demo", active=True, round_no=number)
    def add(table, **kw):
        return insert(table, scope_id=s, **kw)

    site = add("site", code="S01", name="鄂尔多斯演示站")
    staff = {}
    for name in ("customer", "other", "collector", "quality", "reviewer", "herder", "factory", "admin"):
        channel = "buyer" if name in ("customer", "other") else "staff"
        staff[name] = add("actor", subject_key=name, channel=channel, enabled=True)
        add("grant_role", actor_id=staff[name], role_code=name, valid_from=now(), site_id=site)
    collector = staff["collector"]
    quality = staff["quality"]
    lots = {}
    for i, weight in enumerate([6, 4, 2, 60], 1):
        at = "2024-04-21" if i < 3 else now() - timedelta(days=4-i)
        a, b = f"GZ-0{i}", f"SG-0{i}"
        lots[a], lots[b] = create_receipt(s, site, collector, b, a, weight+1, 1, at,
                                          "submitted" if i == 4 else "confirmed")
        if i < 3:
            rows("UPDATE lot SET occurred_at='2024-04-20' WHERE id=%s", lots[a])
    farm = add("farm", site_id=site, code="A", display_name="模拟牧场 A", region="鄂托克旗")
    herd = add("herd", farm_id=farm, code="B-07")
    rows("UPDATE lot SET herd_id=%s WHERE id=%s", herd, lots["GZ-01"])
    evidence = add("evidence", kind="demo", issuer="模拟供应商", visibility="approved",
                   summary="仅来源 A 声明产区", submitted_by=collector)
    add("lot_claim", lot_id=lots["GZ-01"], field_code="origin", claim_value="鄂托克旗",
        evidence_id=evidence, state="approved")
    add("lot_claim", lot_id=lots["GZ-02"], field_code="origin", state="unknown")
    for code, date, qty, unit in [("D-07","2024-05-16",9.6,"kg"), ("T-18","2024-07-22",2,"pc"),
                                   ("C-09","2024-09-08",2,"pc"), ("C-25","2026-09-08",1,"pc")]:
        lots[code] = add("lot", code=code, site_id=site, occurred_at=date, qty=qty, unit=unit,
                         remaining=1 if code.startswith("C") else 0,
                         kind="finished" if code.startswith("C") else "process",
                         release_state="released", quality="pass")
    for code, inputs, output, date, step in [
        ("M-01", [("SG-01",6), ("SG-02",4)], ("D-07",9.6), "2024-05-16", "并批"),
        ("W-18", [("D-07",9.6)], ("T-18",2), "2024-07-22", "织造"),
        ("F-09", [("T-18",2)], ("C-09",2), "2024-09-08", "成衣")]:
        mass = code == "M-01"
        p = add("process", code=code, site_id=site, operator_id=staff["factory"], occurred_at=date,
                step=step, measure="mass" if mass else "work_order", loss_kg=0.4 if mass else None,
                state="confirmed")
        for lot, amount in [*inputs, output]:
            add("process_line", process_id=p, lot_id=lots[lot], amount=amount,
                direction="output" if lot == output[0] else "input")

    for code, batch in [("G-0286","C-09"), ("G-0287","C-09"), ("G-0321","C-25")]:
        item = add("item", code=code, lot_id=lots[batch], sku=batch,
                   description="圆领羊绒衫" if batch == "C-09" else "高领羊绒衫")
        add("item_code", item_id=item, token_hash=digest(code), short_hash=digest(code), state="active")
        if code == "G-0286":
            add("sale_item", item_id=item, buyer_id=staff["customer"], sold_at="2024-11-02",
                state="sold", order_no="DEMO-A", line_no="1", channel="demo")

    rule = dict(name="演示评分", minimum=0, maximum=10, unit="演示分", version="DEMO-01")
    for lot, value, date in [("C-09",10,"2024-09-09"), ("SG-03",11,now()-timedelta(days=1))]:
        ok = value <= rule["maximum"]
        rule_id = add("rule_set", code="DEMO-01-" + lot, revision=1, rules=rule,
                      stage="finished" if ok else "purchase", standard_ref="虚拟量表，仅供演示",
                      valid_from="2024-01-01", approved_by=staff["reviewer"])
        task = add("inspection", task_no="Q-" + lot, lot_id=lots[lot], rule_id=rule_id,
                   sample_no="S-" + lot, sampled_at=date, inspector_id=quality, rule_snapshot=rule,
                   result="pass" if ok else "fail")
        m = add("measurement", inspection_id=task, metric=rule["name"], repeat_no=1,
                raw_value=str(value), actual=value, unit=rule["unit"], method="DEMO-01",
                auto_result="pass" if ok else "fail")
        if ok:
            proof = add("evidence", kind="demo", issuer="模拟自检室", visibility="approved",
                        summary="抽样自检，仅供演示", submitted_by=quality)
            report = add("qc_report", report_no="DEMO-QC-01-R1", revision=1, issuer_type="demo",
                         evidence_id=proof, state="signed", signed_by=staff["reviewer"], signed_at=date)
            add("report_scope", report_id=report, inspection_id=task, lot_id=lots[lot])
        else:
            reason = "模拟实测 11 演示分，超出 0–10 区间"
            rows("UPDATE lot SET quality='fail',release_state='frozen',remaining=2 WHERE id=%s", lots[lot])
            add("lot_hold", lot_id=lots[lot], source_key="NCR-03", reason=reason)
            add("ncr", code="NCR-03", measurement_id=m, owner_id=collector, due_at=now()+timedelta(days=7),
                quantity=2, state="open", reason=reason)
    for lot in ["C-09","C-25"]:
        full = lot == "C-09"
        origin = dict(declared=["鄂托克旗"] if full else [], input_lots=2 if full else 0,
                      unknown_lots=1 if full else 0)
        pub = add("publication", lot_id=lots[lot], revision=1, state="published",
                  public_data={"origin": origin}, manifest_key=lot, published_at=now())
        if full:
            add("publication_report", publication_id=pub, report_id=report)
    if current:
        # Store identities survive a reset. Orders, balances and movements stay in their round.
        rows("""INSERT INTO site(scope_id,code,name,region,is_store)
                SELECT %s,code,name,region,true FROM site WHERE scope_id=%s AND is_store""",
             s,current["id"])
    seed_wardrobe(s)
    bind_accounts(s)
    init_board(s)
    return active()
