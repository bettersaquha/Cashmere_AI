from django.urls import include, path, re_path
from trace import quality, staff, retail
from trace.api import endpoint, demo, submit_or_get, actions, read, board, seed

public = endpoint(lambda scope, role, **kw: read.public(scope, **kw))
api = [
    path("staff/login",staff.login),
    path("staff/logout",staff.logout),
    path("demo", endpoint(demo)),
    path("demo/reset", endpoint(lambda s,w,b: demo(seed(reset=True),None),"POST",("admin",))),
    path("public/items/<slug:token>", public),
    path("public/items/<slug:token>/reports/<slug:report>", public),
    path("public/visits", endpoint(lambda s,w,b: actions.visit(s,b),"POST")),
    path("dashboard/snapshot", endpoint(lambda scope,role: board.snapshot(scope))),
    path("dashboard/stream", board.stream),
    path("ops", endpoint(lambda scope,role: read.operations(scope),roles=("admin","reviewer","quality"))),
    path("records", submit_or_get),
    path("publications/<slug:lot>/publish",endpoint(quality.publish,"POST",("quality",))),
    re_path(r"^retail/(?P<action>store|ship|cancel|restock|isolate)$",endpoint(retail.post,"POST",("admin",))),
    re_path(r"^retail/(?P<action>receive|sell|return)$",endpoint(retail.post,"POST",("retail",))),
    path("inspections/<slug:lot>/results", endpoint(quality.measure,"POST",("quality",))),
    path("inspections/<slug:lot>/approve", endpoint(lambda s,w,b,lot: quality.sign(s,w,lot),"POST",("reviewer",))),
    path("receipts", endpoint(lambda s,w,b: actions.submit(s,w,b,"receipts"),"POST",("collector",))),
    re_path(r"^(?P<kind>receipts|records)/(?P<key>[\w-]+)/approve$",
            endpoint(lambda s,w,b,**kw: actions.approve(s,w,**kw),"POST",("reviewer",))),
    re_path(r"^(?P<kind>receipts|records)/(?P<key>[\w-]+)/reject$",
            endpoint(lambda s,w,b,**kw: actions.approve(s,w,rejection=actions.field(b,"reason",200),**kw),
                     "POST",("reviewer",))),
    re_path(r"^publications/(?P<token>[\w-]+)/(?P<action>suspend|restore)$",
            endpoint(lambda s,w,b,**kw: actions.publication(s,w,**kw),"POST",("quality",))),
    re_path(r"^sales/(?P<token>[\w-]+)/(?P<action>confirm|return)$",
            endpoint(lambda s,w,b,**kw: actions.sale(s,region=b.get("region"),**kw),"POST",("admin",))),
    re_path(r"^me/sale-items/(?P<token>[\w-]+)/feedback/(?P<stage>long|first|year1)$",
            endpoint(lambda s,w,b,**kw: actions.feedback(s,w,body=b,**kw),"PUT",("customer",))),
    path("ncr/<slug:key>/close", endpoint(lambda s,w,b,key: actions.close_case(s,w,key,b),"POST",("quality",))),
]
urlpatterns = [path("api/v1/", include(api))]
