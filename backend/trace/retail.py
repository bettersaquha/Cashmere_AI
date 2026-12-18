"""Per-piece transfers and retail posting within the endpoint's locked round."""
import json
from datetime import timedelta
from uuid import uuid4

from django.utils.timezone import now

from .db import Problem, one, rows, insert, event
from .rollup import is_local
from .seed import digest
from .validation import field


def store_for(s, who):
    shop = one("""SELECT t.id,t.region FROM grant_role g
                  JOIN site t ON t.id=g.site_id AND t.scope_id=g.scope_id AND t.is_store
                  JOIN actor p ON p.id=g.actor_id JOIN scope sc ON sc.id=g.scope_id
                  JOIN staff_account a ON a.company_id=sc.company_id AND a.subject_key=p.subject_key
                    AND a.role_code='retail' AND a.enabled AND a.site_name=t.name
                  WHERE g.scope_id=%s AND g.actor_id=%s AND g.role_code='retail'
                    AND g.valid_from<=statement_timestamp()
                    AND (g.valid_to IS NULL OR g.valid_to>statement_timestamp())""",s,who)
    if not shop:
        raise Problem(403,"门店授权无效，请联系管理员")
    return shop


def overview(s,who=None):
    store = store_for(s,who)["id"] if who is not None else None
    stores = rows("""SELECT id,name,region FROM site WHERE scope_id=%s AND is_store
                     AND (%s::bigint IS NULL OR id=%s) ORDER BY id""",s,store,store)
    orders = rows("""SELECT o.code,o.store_id,t.name AS store,o.status,
                            array_agg(i.code ORDER BY i.code) AS items
                     FROM transfer_order o JOIN site t ON t.id=o.store_id
                     JOIN transfer_line x ON x.transfer_id=o.id JOIN item i ON i.id=x.item_id
                     WHERE o.scope_id=%s AND (%s::bigint IS NULL OR o.store_id=%s)
                     GROUP BY o.id,t.name ORDER BY o.id DESC""",s,store,store)
    items = rows("""SELECT i.code AS token,l.code AS lot,i.description AS style,
                           i.store_id,coalesce(t.name,'企业仓库') AS store,i.stock_state AS state,
                           (i.stock_state='available' AND l.release_state='released' AND l.quality='pass'
                            AND EXISTS(SELECT 1 FROM publication p WHERE p.lot_id=l.id
                                       AND p.state='published')) AS sellable,
                           sale.order_no AS "order"
                    FROM item i JOIN lot l ON l.id=i.lot_id LEFT JOIN site t ON t.id=i.store_id
                    LEFT JOIN LATERAL (SELECT order_no FROM sale_item a WHERE a.scope_id=i.scope_id
                      AND a.item_id=i.id AND a.store_id=i.store_id ORDER BY a.id DESC LIMIT 1) sale
                      ON i.stock_state IN ('sold','returned','isolated')
                    WHERE i.scope_id=%s AND i.stock_state IS NOT NULL
                      AND (%s::bigint IS NULL OR i.store_id=%s) ORDER BY i.code""",s,store,store)
    history = rows("""SELECT i.code AS token,t.name AS store,h.action,h.document AS "order",
                             coalesce(a.display_name,'企业管理员') AS operator,
                             h.recorded_at AS at,coalesce(h.reason,'') AS reason
                      FROM item_stock_entry h JOIN site t ON t.id=h.store_id
                      JOIN item i ON i.id=h.item_id JOIN actor p ON p.id=h.actor_id
                      JOIN scope sc ON sc.id=h.scope_id LEFT JOIN staff_account a
                        ON a.company_id=sc.company_id AND a.subject_key=p.subject_key
                      WHERE h.scope_id=%s AND (%s::bigint IS NULL OR h.store_id=%s)
                      ORDER BY h.id DESC""",s,store,store)
    return dict(stores=stores,orders=orders,items=items,history=history)


def move(s,who,item,store,action,state,document=None,reason=None):
    rows("""UPDATE item SET store_id=%s,stock_state=%s,updated_at=now(),version=version+1
            WHERE scope_id=%s AND id=%s""", None if state=="warehouse" else store,state,s,item["id"])
    insert("item_stock_entry",scope_id=s,item_id=item["id"],store_id=store,actor_id=who,
           prior_state=item["stock_state"],next_state=state,action=action,document=document,reason=reason)


def ready_items(s,tokens,state,store):
    result = rows("""SELECT i.id,i.stock_state,i.lot_id FROM item i JOIN lot l ON l.id=i.lot_id
                     WHERE i.scope_id=%s AND i.code=ANY(%s) AND i.stock_state=%s
                       AND i.store_id IS NOT DISTINCT FROM %s::bigint
                       AND l.release_state='released' AND l.quality='pass'
                       AND EXISTS(SELECT 1 FROM publication p WHERE p.lot_id=l.id AND p.state='published')
                     ORDER BY i.id FOR UPDATE OF i""",s,tokens,state,store)
    if len(result)!=len(tokens):
        raise Problem(409,"请核对单件归属、库存状态和发布状态")
    return result


def ship(s,who,body):
    store = body.get("store_id")
    if type(store) is not int or not 0<store<2**63 or not one(
            "SELECT id FROM site WHERE scope_id=%s AND is_store AND id=%s",s,store):
        raise Problem(400,"请选择有效门店")
    tokens = body.get("items")
    if (not isinstance(tokens,list) or not 1<=len(tokens)<=200 or
            not all(isinstance(t,str) and 0<len(t)<=80 and "\0" not in t for t in tokens)
            or len(set(tokens))!=len(tokens)):
        raise Problem(400,"请勾选 1 至 200 个不同的单件")
    items = ready_items(s,tokens,"warehouse",None)
    number = "FH-"+uuid4().hex[:14].upper()
    order = insert("transfer_order",scope_id=s,store_id=store,code=number,status="sent",sent_by=who)
    for item in items:
        rows("INSERT INTO transfer_line(scope_id,transfer_id,item_id) VALUES (%s,%s,%s)",s,order,item["id"])
        move(s,who,item,store,"ship","transit",number)
    return dict(status="sent",order=number)


def close_transfer(s,who,body,action,shop):
    number = field(body,"order")
    order = one("""SELECT id,store_id FROM transfer_order WHERE scope_id=%s AND code=%s
                   AND status='sent' FOR UPDATE""",s,number)
    if not order or (shop and order["store_id"]!=shop["id"]):
        raise Problem(409,"未找到本店待签收的交接单")
    items = rows("""SELECT i.id,i.store_id,i.stock_state FROM transfer_line x JOIN item i ON i.id=x.item_id
                    WHERE x.scope_id=%s AND x.transfer_id=%s ORDER BY i.id FOR UPDATE OF i""",s,order["id"])
    if not items or any(i["stock_state"]!="transit" or i["store_id"]!=order["store_id"] for i in items):
        raise Problem(409,"交接明细与在途库存不一致")
    cancel = action=="cancel"
    reason = field(body,"reason",200) if cancel else None
    status = "cancelled" if cancel else "received"
    for item in items:
        move(s,who,item,order["store_id"],action,"warehouse" if cancel else "available",number,reason)
    rows("""UPDATE transfer_order SET status=%s,closed_by=%s,closed_at=now(),reason=%s
            WHERE id=%s""",status,who,reason,order["id"])
    return dict(status=status,order=number)


def transact(s,who,body,action,shop):
    token = field(body,"token")
    store = shop["id"]
    if action=="sell":
        item = ready_items(s,[token],"available",store)[0]
        number = "XS-"+uuid4().hex[:14].upper()
        key = insert("sale_item",scope_id=s,item_id=item["id"],order_no=number,line_no="1",
                     channel="retail",sold_at=now(),region=shop["region"],state="sold",
                     store_id=store,operator_id=who)
        state,delta,reason,source = "sold",1,None,f"confirm:{key}"
    else:
        number,reason = field(body,"order"),field(body,"reason",200)
        item = one("""SELECT i.id,i.lot_id,i.stock_state,a.id AS sale FROM item i
                      JOIN sale_item a ON a.item_id=i.id AND a.store_id=i.store_id AND a.state='sold'
                      WHERE i.scope_id=%s AND i.store_id=%s AND i.code=%s AND i.stock_state='sold'
                        AND a.order_no=%s FOR UPDATE OF i,a""",s,store,token,number)
        if not item:
            raise Problem(409,"本店未找到对应的已售单件和原销售单")
        key = item["sale"]
        insert("sale_return",scope_id=s,sale_id=key,return_key=str(key),returned_at=now(),
               operator_id=who,reason=reason)
        rows("UPDATE sale_item SET state='returned',updated_at=now(),version=version+1 WHERE id=%s",key)
        state,delta,source = "returned",-1,f"return:{key}"
    if not one("""UPDATE lot SET remaining=remaining-%s,updated_at=now(),version=version+1 WHERE id=%s
                  AND remaining-%s BETWEEN 0 AND qty RETURNING id""",delta,item["lot_id"],delta):
        raise Problem(409,"批次库存不一致，请联系企业复核")
    insert("stock_entry",scope_id=s,lot_id=item["lot_id"],delta=-delta,reason="零售" if delta>0 else "退货待验",
           source_key=source,recorded_by=who)
    move(s,who,item,store,action,state,number,reason)
    event(s,source,"confirm" if delta>0 else "return",region=shop["region"],sales=delta)
    return dict(status=state,order=number)


def apply_action(s,who,body,action):
    if action=="store":
        name,region = field(body,"name"),field(body,"region")
        if not is_local(region):
            raise Problem(400,"请填写有效的市区编码")
        if one("SELECT id FROM site WHERE scope_id=%s AND is_store AND name=%s",s,name):
            raise Problem(409,"已有同名门店")
        store = insert("site",scope_id=s,code="STORE-"+uuid4().hex,name=name,region=region,is_store=True)
        return dict(status="created",store_id=store)
    if action=="ship":
        return ship(s,who,body)
    shop = store_for(s,who) if action in ("receive","sell","return") else None
    if action in ("receive","cancel"):
        return close_transfer(s,who,body,action,shop)
    if action in ("sell","return"):
        return transact(s,who,body,action,shop)
    if action not in ("restock","isolate"):
        raise Problem(400,"无效的库存操作")
    item = one("""SELECT id,store_id,stock_state FROM item WHERE scope_id=%s AND code=%s
                  AND stock_state='returned' FOR UPDATE""",s,field(body,"token"))
    if not item:
        raise Problem(409,"单件不在退货待验状态")
    state = "available" if action=="restock" else "isolated"
    move(s,who,item,item["store_id"],action,state,reason=field(body,"reason",200))
    return dict(status=state)


def post(s,who,body,action):
    key = field(body,"request_id")
    signature = digest(json.dumps([action,body],sort_keys=True))
    old = one("""SELECT response,body_hash FROM idempotency WHERE scope_id=%s AND principal=%s
                 AND operation='retail' AND request_key=%s""",s,str(who),key)
    if old:
        if old["body_hash"]!=signature:
            raise Problem(409,"同一请求编号不能用于不同操作")
        return json.loads(old["response"])
    answer = apply_action(s,who,body,action)
    insert("idempotency",scope_id=s,principal=str(who),operation="retail",request_key=key,
           body_hash=signature,response=answer,expires_at=now()+timedelta(days=1))
    return answer
