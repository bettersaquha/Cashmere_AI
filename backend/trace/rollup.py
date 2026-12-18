"""Build a fresh hierarchy from disjoint local facts. Never query a parent."""
import json
import logging
from collections import Counter
from functools import lru_cache

from django.conf import settings
from django.utils.timezone import localdate

_geo = json.loads((settings.ROOT / "shared/geography.json").read_text(encoding="utf8"))
COUNTRIES = _geo["countries"]
# Internal demo identifiers, separate from the map's Chinese administrative codes.
OVERSEAS = {
    "FR-IDF": ["法兰西岛大区", "FR", "province"],
    "FR-PARIS": ["巴黎", "FR-IDF", "city"],
    "FR-ARA": ["奥弗涅-罗讷-阿尔卑斯大区", "FR", "province"],
    "FR-LYON": ["里昂", "FR-ARA", "city"],
    "GB-ENG": ["英格兰", "GB", "province"],
    "GB-LONDON": ["伦敦", "GB-ENG", "city"],
    "GB-SCT": ["苏格兰", "GB", "province"],
    "GB-EDINBURGH": ["爱丁堡", "GB-SCT", "city"],
    "JP-OSAKA-FU": ["大阪府", "JP", "province"],
    "JP-OSAKA": ["大阪市", "JP-OSAKA-FU", "city"],
    "JP-KYOTO-FU": ["京都府", "JP", "province"],
    "JP-KYOTO": ["京都市", "JP-KYOTO-FU", "city"],
    "MN-ULAANBAATAR": ["乌兰巴托", "MN", "city"],
    "MN-ORKHON": ["鄂尔浑省", "MN", "province"],
    "MN-ERDENET": ["额尔登特", "MN-ORKHON", "city"],
    "PK-PUNJAB": ["旁遮普省", "PK", "province"],
    "PK-LAHORE": ["拉合尔", "PK-PUNJAB", "city"],
    "PK-SINDH": ["信德省", "PK", "province"],
    "PK-KARACHI": ["卡拉奇", "PK-SINDH", "city"],
}
AREAS = {**_geo["areas"], **OVERSEAS}
REGIONS = {**COUNTRIES, **{code: row[0] for code, row in AREAS.items()
                           if code.isdigit() or code in OVERSEAS}}
log = logging.getLogger(__name__)


def is_local(code):
    return (isinstance(code, str) and code in REGIONS and code in AREAS
            and AREAS[code][2] in ("city", "district"))


@lru_cache(maxsize=512)
def warn_once(level, code):
    log.warning("看板缺少%s归属，保留下级合计或列入未归属统计 (code=%s)", level, code)


def rollup(scans, sales, stamp, *, business_day=None, period_start=None):
    """Input counters are keyed by the original observation code only."""
    districts, cities, provinces, countries = {}, {}, {}, {}
    excluded = Counter(unknown=0, coarse_scans=0, unlocated_sales=0)

    def add(table, code, name, parent, source):
        row = table.setdefault(code, dict(code=code, name=name, parent_code=parent,
                                          scans=0, sales=0))
        for key in ("scans", "sales"):
            row[key] += source[key]

    def city(code, source):
        if code in AREAS and AREAS[code][2] == "city":
            name, parent, _ = AREAS[code]
            # A municipality also represents its province-equivalent tier.
            add(cities, code, name, code if parent in COUNTRIES else parent, source)
        else:
            warn_once("市级", code)
            # Preserve the known district subtotal even if the directory is incomplete.
            parent = code if code in AREAS and AREAS[code][2] == "province" else None
            add(cities, "missing-city-" + str(code), "未匹配地市", parent, source)

    for code in scans.keys() | sales.keys():
        if not is_local(code):
            warn_once("市区", code if code in REGIONS else "unknown")
            excluded["coarse_scans" if code in REGIONS else "unknown"] += scans.get(code, 0)
            excluded["unlocated_sales"] += sales.get(code, 0)
            continue
        name, parent, level = AREAS[code]
        source = dict(scans=scans.get(code, 0), sales=sales.get(code, 0))
        if level == "district":
            add(districts, code, name, parent, source)
        else:
            city(code, source)

    for row in districts.values():
        city(row["parent_code"], row)
    for row in cities.values():
        code = row["parent_code"]
        if code in AREAS and (AREAS[code][2] == "province" or code == row["code"]):
            name, country, _ = AREAS[code]
            if country not in COUNTRIES:
                warn_once("国家", code)
                country = None
            add(provinces, code, name, country, row)
        else:
            warn_once("省级", code)
            # Only domestic catalog entries can fall back to the Chinese grouping.
            country = None if row["code"] in OVERSEAS else "CN"
            add(provinces, f"missing-province-{country}-{code}", "未匹配省区", country, row)
    for row in provinces.values():
        code = row["parent_code"] or "unassigned"
        add(countries, code, COUNTRIES.get(code, "国家未匹配"), None, row)

    def layer(table, basis):
        return dict(updated_at=stamp.isoformat(), business_day=(business_day or localdate(stamp)).isoformat(),
                    **({"period_start": period_start} if period_start else {}),
                    basis=basis, rows=sorted(table.values(), key=lambda r: r["code"]),
                    sales=sum(r["sales"] for r in table.values()),
                    scans=sum(r["scans"] for r in table.values()))

    hierarchy = dict(
        districts=layer(districts, "区旗县原始记录"),
        cities=layer(cities, "市本级与所属区旗县合计"),
        provinces=layer(provinces, "所属地市合计，省级城市按同级计一次"),
        countries=layer(countries, "所属省级行政区合计"),
    )
    window = "北京时间本轮累计" if period_start else "北京时间统计日"
    return dict(hierarchy=hierarchy,
                metric_basis={"scans": window+"去重有效扫码，地区合计仅含市区已归属记录",
                              "sales": window+"售出且未退货的市区已归属单件"},
                sales=hierarchy["countries"]["sales"],
                regions=[dict(code=r["code"], name=r["name"], count=r["scans"])
                         for r in hierarchy["countries"]["rows"] if r["scans"]],
                **excluded)
