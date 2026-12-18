"""Add one independent day of district-level activity to the active demo only."""
import json
from datetime import timedelta
from random import Random

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils.timezone import localtime

from trace.actions import feedback
from trace.db import active, insert, one, rows
from trace.rollup import is_local

# Independent district fixtures. No province or country rows are inserted.
UNITS = {
    "150624": 318, "150602": 237, "150603": 142, "150627": 89, "150623": 56,
    "150105": 168, "150102": 93, "150203": 115, "150204": 63, "150402": 78,
    "620102": 176, "620103": 103, "620105": 77, "620502": 91, "620702": 63,
    "420106": 108, "420102": 94, "420111": 76, "420502": 58, "420606": 41,
    "220104": 87, "220102": 55, "220202": 62, "220204": 31, "220602": 28,
}
# A separate batch makes this additive for rounds already containing DEMO-MAP.
EXTRA_UNITS = {
    "520102": 73, "520103": 64, "520115": 51, "520302": 48, "520201": 36,
    "110101": 96, "110102": 83, "110105": 187, "110108": 142, "110106": 65, "110112": 54,
    "340104": 102, "340111": 87, "340103": 49, "340202": 66, "340802": 44,
    "FR-PARIS": 195, "FR-LYON": 82,
    "GB-LONDON": 154, "GB-EDINBURGH": 68,
    "JP-OSAKA": 208, "JP-KYOTO": 139,
    "MN-ULAANBAATAR": 113, "MN-ERDENET": 51,
    "PK-KARACHI": 76, "PK-LAHORE": 48,
}
REVIEWS = [
    "领口柔软，贴身穿很舒服。", "希望增加洗护说明。", "袖长合适，颜色和实物一致。",
    "想了解牧场和收绒时间。", "包装完整，尺码合适。", "希望有更多浅色款。",
]
# Hourly activity weights in Beijing time.
WEIGHTS = [2, 1, 1, 1, 1, 2, 5, 11, 26, 42, 54, 49, 35, 31, 46, 58, 51, 43, 36, 52, 68, 56, 29, 12]


def fixtures(start, end, prefix, volumes):
    rng = Random(prefix)
    hours = list(range(end.hour + 1))
    weights = WEIGHTS[:len(hours)]
    weights[-1] *= max(1, end.minute) / 60
    result = []
    for code, units in volumes.items():
        if not is_local(code):
            raise CommandError(f"Expected city or district code: {code}")
        for _ in range(units):
            hour = rng.choices(hours, weights)[0]
            floor = start + timedelta(hours=hour)
            seen = floor + min(timedelta(hours=1), end-floor) * rng.random()
            sale = max(start, seen - timedelta(minutes=rng.randint(2, 85)))
            result.append(dict(token=f"{prefix}-{len(result)+1:04d}", region=code,
                               sold=sale.isoformat(), seen=seen.isoformat() if rng.random()<.64 else None))
    return result


@transaction.atomic
def populate(*, extra=False):
    scope = active("FOR UPDATE OF s")
    if not scope:
        raise CommandError("请先初始化演示库")
    s = scope["id"]
    end = localtime()
    start = end.replace(hour=0, minute=0, second=0, microsecond=0)
    group = "GLOBAL" if extra else "MAP"
    prefix = f"DEMO-{group}-{start:%Y%m%d}"
    if one("SELECT id FROM lot WHERE scope_id=%s AND code=%s", s, prefix):
        return {"round": scope["round"], "batch": prefix, "added": 0}
    site = one("SELECT id FROM site WHERE scope_id=%s AND code='S01'", s)["id"]
    data = fixtures(start, end, prefix, EXTRA_UNITS if extra else UNITS)
    batch = insert("lot", scope_id=s, code=prefix, site_id=site, occurred_at=start-timedelta(days=7),
                   unit="pc", qty=len(data), remaining=0, kind="finished",
                   release_state="released", quality="pass")
    buyer = insert("actor", scope_id=s, subject_key=prefix, channel="buyer", enabled=False)
    # Isolate the simulated imports from the published sample garments and customers.
    rows("""INSERT INTO item(scope_id,lot_id,code,sku,description)
            SELECT %s,%s,token,'DEMO-MAP','看板演示羊绒衫'
            FROM unnest(%s::text[]) AS token""", s, batch, [r["token"] for r in data])
    raw = json.dumps(data)
    rows("""INSERT INTO sale_item(scope_id,item_id,buyer_id,sold_at,region,state,order_no,line_no,channel)
            SELECT i.scope_id,i.id,%s,d.sold,d.region,'sold',i.code,'1','demo'
            FROM jsonb_to_recordset(%s::jsonb) AS d(token text,region text,sold timestamptz)
            JOIN item i ON i.code=d.token WHERE i.scope_id=%s AND i.lot_id=%s""", buyer, raw, s, batch)
    rows("""INSERT INTO visit(scope_id,item_id,event_key,observed_at,entry,session_digest,region)
            SELECT i.scope_id,i.id,i.code,d.seen,'wx',encode(sha256(convert_to(i.code,'UTF8')),'hex'),d.region
            FROM jsonb_to_recordset(%s::jsonb) AS d(token text,region text,seen timestamptz)
            JOIN item i ON i.code=d.token WHERE i.scope_id=%s AND i.lot_id=%s AND d.seen IS NOT NULL""",
         raw, s, batch)
    rows("""INSERT INTO first_scan(scope_id,sale_id,visit_id,item_id)
            SELECT a.scope_id,a.id,v.id,a.item_id FROM sale_item a
            JOIN visit v ON v.item_id=a.item_id WHERE a.scope_id=%s AND a.buyer_id=%s""", s, buyer)
    # Use the same transactional event keys and payloads as interactive submissions.
    rows("""INSERT INTO outbox(scope_id,event_key,kind,payload,occurred_at,state,attempts,next_at)
            SELECT scope_id,'confirm:'||id,'confirm',jsonb_build_object('sales',1,'region',region),
                   sold_at,'pending',0,now() FROM sale_item WHERE scope_id=%s AND buyer_id=%s
            UNION ALL
            SELECT v.scope_id,'visit:'||v.id,'visit',
                   jsonb_build_object('scans',1,'first_scans',1,'region',v.region),
                   v.observed_at,'pending',0,now()
            FROM visit v JOIN item i ON i.id=v.item_id WHERE v.scope_id=%s AND i.lot_id=%s""",
         s, buyer, s, batch)
    visited = [r for r in data if r["seen"]]
    reviews = [] if extra else REVIEWS
    for i, answer in enumerate(reviews):
        token = visited[i*len(visited)//len(reviews)]["token"]
        feedback(s, buyer, token, "first", {"answers": ["【模拟回访】"+answer]})
    return {"round": scope["round"], "batch": prefix, "added": len(data),
            "scans": len(visited), "reviews": len(reviews)}


class Command(BaseCommand):
    help = "给当前演示轮次补充当日市区销量、扫码和回访。同日重复执行不叠加。"

    def add_arguments(self, parser):
        parser.add_argument("--extra", action="store_true", help="仅添加贵州、北京、安徽和五国增补批次")

    def handle(self, **options):
        if not options["extra"]:
            self.stdout.write(str(populate()))
        self.stdout.write(str(populate(extra=True)))
