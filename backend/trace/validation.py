from datetime import date
from decimal import Decimal, InvalidOperation
import re

from django.utils.timezone import localdate

from .db import Problem


def field(body, key, limit=100):
    value = body.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit or "\0" in value:
        raise Problem(400, f"{key} 不能为空或超过 {limit} 字")
    return value.strip()


def weight(value):
    try:
        v = Decimal(str(value))
        if v.is_finite() and 0 <= v <= 99999999 and v.as_tuple().exponent >= -3:
            return v
    except InvalidOperation:
        pass
    raise Problem(400, "重量需为非负数字，最多三位小数")


def positive(value):
    qty = weight(value)
    if not qty:
        raise Problem(400, "投入与产出数量必须为正")
    return qty


def code(body, key):
    value = field(body, key, 40)
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", value):
        raise Problem(400, "批号和工单号限字母、数字、下划线和横线")
    return value


def business_date(body):
    raw = field(body, "date", 10)
    try:
        day = date.fromisoformat(raw)
    except ValueError:
        raise Problem(400, "请填写正确的业务日期")
    if day.isoformat() != raw or day > localdate():
        raise Problem(400, "日期格式应为 YYYY-MM-DD，不能使用未来日期")
    return raw
