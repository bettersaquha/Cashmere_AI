"""Consumer test service. Allow only WeChat private access in the hosting console."""
from django.conf import settings
from django.db import DatabaseError
from django.http import JsonResponse
from django.urls import path
from django.views.decorators.http import require_safe

from trace import actions, read, staff
from trace.api import endpoint, demo
from trace.db import active, Problem


@require_safe
def health(request):
    return JsonResponse({"ok": True})


@require_safe
def ready(request):
    try:
        ok = bool(active())
    except DatabaseError:
        ok = False
    return JsonResponse({"ok": ok}, status=200 if ok else 503)


def wechat(view):
    def handle(request, **kwargs):
        # Only trust gateway-injected identity on the WeChat private ingress.
        if request.headers.get("X-WX-APPID") != settings.WX_APPID or not request.headers.get("X-WX-OPENID"):
            return JsonResponse({"detail": "请在关联的微信小程序内访问"}, status=403)
        return view(request, **kwargs)
    return handle


def visit(request):
    def record(scope, actor, body):
        if not isinstance(body.get("event_id"), str) or len(body["event_id"]) > 80:
            raise Problem(400, "无效的扫码事件")
        session = staff.digest("cloud-visit", request.headers["X-WX-OPENID"])
        return actions.visit(scope, {
            "token": body.get("token"), "entry": "wx", "session": session,
            "event_id": staff.digest(session, body["event_id"]),
        })
    return endpoint(record, "POST")(request)


public = wechat(endpoint(lambda scope, role, **kw: read.public(scope, **kw)))
urlpatterns = [
    path("healthz", health),
    path("readyz", ready),
    path("api/v1/demo", wechat(endpoint(demo))),
    path("api/v1/public/items/<slug:token>", public),
    path("api/v1/public/items/<slug:token>/reports/<slug:report>", public),
    path("api/v1/public/visits", wechat(visit)),
]
