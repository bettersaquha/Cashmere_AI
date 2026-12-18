"""Local staff credentials. Client parameters never determine the authorized actor."""
import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils.timezone import now
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .db import active, one, rows, insert, Problem

JOBS = {
    "herder": ("牧民","苏日娜","阿尔巴斯牧场"),
    "collector": ("收绒","巴特尔","阿尔巴斯收绒站"),
    "factory": ("分梳","王海峰","原绒分梳车间"),
    "spinner": ("纺纱","李娜","纺纱车间"),
    "garment": ("成衣制造","刘欣","成衣车间"),
    "retail": ("零售","赵琪","鄂尔多斯旗舰店"),
}
MANAGERS = ("admin","quality","reviewer")


def digest(purpose, text):
    return hmac.new(settings.SECRET_KEY.encode(), (purpose + ":" + text).encode(), hashlib.sha256).hexdigest()


def console_key():
    return digest("local-console","ops")


def directory(s):
    return rows("""SELECT a.display_name AS name,a.role_code AS role,a.site_name AS site,
                          a.enabled AND p.enabled AND EXISTS(
                            SELECT 1 FROM grant_role g WHERE g.scope_id=p.scope_id AND g.actor_id=p.id
                            AND g.role_code=a.role_code AND g.valid_from<=statement_timestamp()
                            AND (g.valid_to IS NULL OR g.valid_to>statement_timestamp())) AS enabled
                   FROM staff_account a JOIN scope sc ON sc.company_id=a.company_id
                   JOIN actor p ON p.scope_id=sc.id AND p.subject_key=a.subject_key AND p.channel='staff'
                   WHERE sc.id=%s ORDER BY a.id""",s)


def bind_accounts(s):
    """Recreate per-round staff actors, without restoring revoked grants on ordinary reads."""
    rows("""INSERT INTO site(scope_id,code,name,region,is_store)
            VALUES (%s,'STORE-01',%s,'150602',true) ON CONFLICT DO NOTHING""",s,JOBS["retail"][2])
    rows("""INSERT INTO actor(scope_id,channel,subject_key,enabled)
            SELECT s.id,'staff',a.subject_key,true FROM staff_account a
            JOIN scope s ON a.company_id=s.company_id WHERE s.id=%s
            ON CONFLICT(scope_id,channel,subject_key) DO NOTHING""",s)
    rows("""INSERT INTO grant_role(scope_id,actor_id,role_code,site_id,valid_from)
            SELECT s.id,p.id,a.role_code,t.id,now() FROM staff_account a
            JOIN scope s ON a.company_id=s.company_id
            JOIN actor p ON p.scope_id=s.id AND p.channel='staff' AND p.subject_key=a.subject_key
            JOIN site t ON t.scope_id=s.id AND
                ((a.role_code='retail' AND t.is_store AND t.name=a.site_name)
                  OR (a.role_code<>'retail' AND t.code='S01'))
            WHERE s.id=%s AND NOT EXISTS (SELECT 1 FROM grant_role g WHERE g.actor_id=p.id)""",s)


@transaction.atomic
def issue(subject, role, name, site):
    """Used by the local operator command only. Never expose code generation over HTTP."""
    if role not in JOBS or (subject != role and not subject.startswith("worker-")):
        raise ValueError("无效的生产账号或岗位")
    s = active("FOR UPDATE OF s")["id"]
    if role=="retail" and site != JOBS["retail"][2] and not one(
            "SELECT id FROM site WHERE scope_id=%s AND is_store AND name=%s",s,site):
        raise ValueError("请先在企业管理端建立同名门店")
    code = secrets.token_hex(12).upper()
    stored = one("""INSERT INTO staff_account(company_id,subject_key,role_code,display_name,site_name,code_digest)
                    SELECT company_id,%s,%s,%s,%s,%s FROM scope WHERE id=%s
                    ON CONFLICT(company_id,subject_key) DO UPDATE SET
                      code_digest=excluded.code_digest,enabled=true,display_name=excluded.display_name,
                      site_name=excluded.site_name
                    WHERE staff_account.role_code=excluded.role_code
                      AND (excluded.role_code<>'retail' OR staff_account.site_name=excluded.site_name)
                    RETURNING id""",
                 subject,role,name,site,digest("staff-code",code),s)
    if not stored:
        raise ValueError("此员工编号已绑定其他岗位")
    rows("UPDATE staff_session SET revoked_at=now() WHERE account_id=%s AND revoked_at IS NULL",stored["id"])
    bind_accounts(s)
    return code


def identity(s, account):
    person = one("""SELECT a.id,a.display_name AS name,a.site_name AS site,a.role_code AS role,p.id AS actor
                    FROM staff_account a JOIN scope s ON s.company_id=a.company_id
                    JOIN actor p ON p.scope_id=s.id AND p.subject_key=a.subject_key AND p.channel='staff'
                    JOIN grant_role g ON g.actor_id=p.id AND g.scope_id=s.id AND g.role_code=a.role_code
                    WHERE s.id=%s AND a.id=%s AND a.enabled AND p.enabled
                    AND g.valid_from<=statement_timestamp()
                    AND (g.valid_to IS NULL OR g.valid_to>statement_timestamp())
                    FOR SHARE OF a,p,g""",s,account)
    if not person:
        raise Problem(403,"账号已停用或岗位授权已失效，请联系企业管理员")
    return person.pop("actor"),person


def session(request):
    scheme, _, token = request.headers.get("Authorization","").partition(" ")
    if scheme != "Bearer" or not token or len(token)>128:
        raise Problem(401,"请使用企业分配的个人登录码登录")
    result = one("""SELECT id,account_id FROM staff_session
                    WHERE token_digest=%s AND revoked_at IS NULL AND expires_at>now() FOR SHARE""",
                 digest("staff-token",token))
    if not result:
        raise Problem(401,"登录已失效，请重新登录")
    return result


@never_cache
@api_view(["POST"])
@transaction.atomic
def login(request):
    code = request.data.get("code") if isinstance(request.data,dict) else None
    if not isinstance(code,str) or not 1 <= len(code) <= 80:
        raise Problem(401,"个人登录码无效")
    scope = active("FOR SHARE OF s")
    account = one("SELECT id FROM staff_account WHERE enabled AND code_digest=%s FOR SHARE",
                  digest("staff-code",code.strip().upper()))
    if not account or not scope:
        raise Problem(401,"个人登录码无效")
    _,profile = identity(scope["id"],account["id"])
    token = secrets.token_urlsafe(32)
    insert("staff_session",account_id=account["id"],token_digest=digest("staff-token",token),
           expires_at=now()+timedelta(days=7))
    return Response({"profile":profile,"token":token})


@never_cache
@api_view(["POST"])
@transaction.atomic
def logout(request):
    current = session(request)
    rows("UPDATE staff_session SET revoked_at=now() WHERE id=%s",current["id"])
    return Response({"ok":True})
