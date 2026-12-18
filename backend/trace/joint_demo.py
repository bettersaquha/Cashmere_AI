"""Linked samples for the local demo round. No changes to existing stock or accounts."""
import json
import logging
from datetime import datetime, time, timedelta

from django.db import transaction
from django.utils.timezone import localdate, make_aware

from . import actions, quality, retail, staff
from .db import Problem, active, actor, insert, one, rows

KIND = "joint_demo_v1"
log = logging.getLogger(__name__)
STYLES = [
    ("鄂托克旗白绒示范牧场", "圆领套衫", "燕麦白", "M", "平针", "26"),
    ("鄂托克前旗沙柳示范牧场", "落肩开衫", "浅驼", "L", "双面针", "28"),
    ("杭锦旗河畔示范牧场", "半高领衫", "松石绿", "S", "罗纹", "32"),
    ("达拉特旗北坡示范牧场", "绞花毛衣", "雾蓝", "XL", "绞花", "24"),
    ("乌审旗南滩示范牧场", "披肩", "暖灰", "均码", "提花", "30"),
]


def plan(day):
    return {"date": day.isoformat(), "lines": [
        dict(farm=farm, style=style, color=color, size=size, weaving=weaving,
             yarn=yarn, net=6 + (day.day+i) % 5)
        for i, (farm, style, color, size, weaving, yarn) in enumerate(STYLES)
    ]}


def operators(s):
    result = {role: actor(s, role) for role in ("admin", "quality", "reviewer")}
    for role in staff.JOBS:
        account = one("""SELECT a.id FROM staff_account a JOIN scope sc ON sc.company_id=a.company_id
                         WHERE sc.id=%s AND a.subject_key=%s AND a.role_code=%s""", s, role, role)
        if not account:
            raise Problem(409, "缺少演示账号 " + role)
        result[role], _ = staff.identity(s, account["id"])
    return result


def populate(s, data):
    date = data["date"]
    tag = "LT" + date.replace("-", "")
    who = operators(s)
    approved = who["reviewer"]
    store = retail.store_for(s, who["retail"])["id"]

    def submit(role, key, body, status="approve"):
        kind = "receipts" if role == "collector" else "records"
        result = actions.submit(s, who[role], dict(body, request_id=key), kind)
        if status != "pending":
            actions.approve(s, approved, kind, result["id"], None if status=="approve" else status)
        return result["id"]

    def inspect(lot, score):
        check = quality.measure(s, who["quality"], {"value": score}, lot)
        if check["status"] == "review":
            quality.sign(s, approved, lot)

    def transfer(role, action, key, **body):
        return retail.post(s, who[role], dict(body, request_id=action+"-"+key), action)

    def work(role, lot, step, inputs, qty, status, **fields):
        details = dict(kind="finished" if role=="garment" else "process",
                       date=date, order="WO-"+lot, step=step, site="联调"+step+"车间",
                       team="甲班" if i%2 else "乙班", qty=qty,
                       inputs=[dict(lot=code, amount=weight) for code, weight in inputs], **fields)
        submit(role, lot, dict(lot=lot, details=details), status)

    purchases, tokens = [], []
    for i, line in enumerate(data["lines"], 1):
        key = f"{tag}-{i:02d}"
        fleece = "GZ-"+key
        net = line["net"]
        submit("herder", fleece, dict(lot=fleece, details=dict(
            kind="shear", date=date, site=line["farm"], herd="Q-"+key, proof="ZP-"+key,
            weight=net+5, remark="联调样本 · 分色装袋，凭证随批移交")),
            "pending" if i==5 else "approve")
        source = fleece if i<5 else "GZ-"+tag+"-01"
        amount = net if i<5 else 2
        purchase = submit("collector", "SG-"+key, dict(
            date=date, site="联调收绒站"+str(i), operator="交接员"+str(i),
            source=source, source_lot=source, gross=amount+1, tare=1, proof="JJ-"+key),
            "pending" if i==5 else "approve")
        purchases.append(purchase)
        if i<5:
            inspect(purchase, 6+i if i<4 else "")

        # Three released chains leave material for pending and returned documents.
        upstream = min(i, 3)
        material = f"{tag}-{upstream:02d}"
        comb = [(purchases[upstream-1], 4 if i<=3 else 1)]
        if i==3:
            comb = [(purchases[0], 1), (purchases[2], 3)]
        state = "approve" if i<4 else "pending" if i==4 else "请补充投料称重凭证"
        work("factory", "D-"+key, "并批" if i==3 else "分梳", comb,
             "3.2" if i<=3 else "0.8", state, loss="0.8" if i<=3 else "0.2")
        work("spinner", "Y-"+key, "纺纱", [("D-"+material, 2 if i<=3 else "0.5")],
             "1.9" if i<=3 else "0.45", state, loss="0.1" if i<=3 else "0.05",
             yarn_count=line["yarn"], plies="2", color=line["color"])
        lot = "C-"+key
        qty = 2 if i<=2 else 1
        work("garment", lot, "成衣", [("Y-"+material, "0.8" if qty==2 else "0.4")],
             qty, "pending" if i==5 else "approve", style="联调"+line["style"],
             size=line["size"], weaving=line["weaving"], color=line["color"])
        if i<=3:
            inspect(lot, 10-i)
            quality.publish(s, who["quality"], {}, lot)
            tokens.extend(f"XY-{lot}-{n:03d}" for n in range(1,qty+1))
        elif i==4:
            inspect(lot, 11)  # frozen, open NCR; never sent to the store

    for n, token in enumerate(tokens):
        shipment = transfer("admin", "ship", token, store_id=store, items=[token])
        if n==4:
            continue  # pending receipt
        transfer("retail", "receive", token, order=shipment["order"])
        if n==3:
            continue  # available for a manual sale
        sale = transfer("retail", "sell", token, token=token)
        if n==2:
            transfer("retail", "return", token, token=token, order=sale["order"], reason="联调 · 尺码不合，待验收")
    return {"purchases": purchases, "items": tokens}


@transaction.atomic
def enqueue(day):
    scope = active("FOR UPDATE OF s")
    if not scope or day < localdate():
        raise Problem(409, "请在当前演示轮次安排今日或未来的联调数据")
    s = scope["id"]
    key = KIND + ":" + day.isoformat()
    old = one("SELECT state FROM outbox WHERE scope_id=%s AND event_key=%s", s, key)
    if old:
        return old["state"]
    payload = plan(day)
    due = make_aware(datetime.combine(day, time.min))
    ready = day == localdate()
    if ready:
        payload["result"] = populate(s, payload)
    else:
        operators(s)
    state = "done" if ready else "pending"
    insert("outbox", scope_id=s, event_key=key, kind=KIND, payload=payload,
           occurred_at=due, next_at=due, state=state, attempts=0)
    return state


def run_due(s, stamp):
    """Called under the board lock. A failed plan must not stop the live stream."""
    for job in rows("""SELECT id,payload FROM outbox WHERE scope_id=%s AND kind=%s
                       AND state='pending' AND occurred_at<=%s AND next_at<=%s
                       ORDER BY occurred_at LIMIT 1 FOR UPDATE SKIP LOCKED""", s, KIND, stamp, stamp):
        try:
            with transaction.atomic():
                data = json.loads(job["payload"])
                data["result"] = populate(s, data)
                rows("UPDATE outbox SET state='done',payload=%s,updated_at=now() WHERE id=%s",
                     json.dumps(data), job["id"])
        except Exception as error:
            log.exception("联调批次生成失败，已回滚该批次")
            rows("""UPDATE outbox SET attempts=attempts+1, error_code=%s,
                    state=CASE WHEN attempts>=4 THEN 'dead' ELSE 'pending' END,
                    next_at=%s,updated_at=now() WHERE id=%s""",
                 type(error).__name__, stamp + timedelta(minutes=1), job["id"])
