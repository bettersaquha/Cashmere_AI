from secrets import compare_digest
from django.db import transaction
from django.views.decorators.cache import never_cache
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import read, actions, board, production, staff
from .db import active, actor, Problem
from .seed import seed


def endpoint(view, method="GET", roles=()):
    @never_cache
    @api_view([method])
    @transaction.atomic
    def handle(request, **params):
        role = request.headers.get("X-Demo-Role", "")
        protected = bool(roles and roles[0] in staff.JOBS)
        if roles and not protected:
            if role not in roles or request.headers.get("Authorization"):
                raise Problem(403, "当前身份无权执行此操作")
            if role in staff.MANAGERS and not compare_digest(
                    request.headers.get("X-Console-Key","").encode(),staff.console_key().encode()):
                raise Problem(403,"仅企业管理端可执行此操作")
        writing = method != "GET"
        # A round is small and local. Serialize writes against reset and duplicate submissions.
        scope = active("FOR UPDATE OF s" if writing else "FOR SHARE OF s")
        if not scope:
            raise Problem(503, "演示环境尚未初始化")
        if protected:
            account = staff.session(request)["account_id"]
            who,profile = staff.identity(scope["id"],account)
            if role or profile["role"] not in roles:
                raise Problem(403,"当前岗位无权执行此操作")
            if not writing:
                return Response(view(scope,profile,who))
        if writing:
            body = request.data
            if not isinstance(body, dict) or type(body.get("round")) is not int or body["round"] != scope["round"]:
                raise Problem(409, "演示轮次已变更，请刷新后再试")
            if not protected:
                who = actor(scope["id"],role) if roles else None
            elif any(k in body for k in ("role","actor_id","account_id")):
                raise Problem(403,"不允许指定其他身份")
            return Response(view(scope["id"],who,body,**params))
        return Response(view(scope,role,**params))
    return handle


def demo(scope, role):
    return {"round": scope["round"], "dataset":"demo"}


def field_records(scope, profile, who):
    if profile["role"] == "retail":
        from .retail import overview
        return dict(round=scope["round"],profile=profile,records=[],materials=[],
                    retail=overview(scope["id"],who))
    return dict(round=scope["round"],profile=profile,
                records=read.records(scope["id"],profile["role"],who),
                materials=production.materials(scope["id"],profile["role"]))


def submit_or_get(request):
    return (get_records if request.method in ("GET","HEAD") else submit_record)(request)


get_records = endpoint(field_records,roles=tuple(staff.JOBS))
submit_record = endpoint(lambda s,w,b: actions.submit(s,w,b,"records"),"POST",("herder","factory","spinner","garment"))
