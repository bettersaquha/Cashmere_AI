"""Small parameterized SQL layer. Identifiers only come from source constants."""
from django.db import connection
from django.utils.timezone import now
from psycopg.types.json import Jsonb
from rest_framework.exceptions import APIException


class Problem(APIException):
    def __init__(self, status, message):
        self.status_code = status
        super().__init__(message)


def rows(sql, *args):
    with connection.cursor() as c:
        c.execute(sql, args)
        if not c.description:
            return []
        keys = [col[0] for col in c.description]
        return [dict(zip(keys, values)) for values in c.fetchall()]


def one(sql, *args):
    return next(iter(rows(sql, *args)), None)


def insert(table, **kw):
    params = [Jsonb(v) if isinstance(v, (list, dict)) else v for v in kw.values()]
    return one(f"INSERT INTO {table} ({','.join(kw)}) VALUES ({','.join(['%s'] * len(kw))}) RETURNING id",
               *params)["id"]


def active(lock=""):
    return one("""SELECT s.id,s.round_no AS round FROM scope s JOIN company c ON c.id=s.company_id
                  WHERE c.code='XY-DEMO' AND s.dataset='demo' AND s.active """ + lock)


def actor(s, name):
    person = one("SELECT id FROM actor WHERE scope_id=%s AND subject_key=%s AND enabled", s, name)
    if not person:
        raise Problem(403, "演示身份无权执行该操作")
    return person["id"]


def event(s, key, kind, **payload):
    insert("outbox", scope_id=s, event_key=key, kind=kind, payload=payload, occurred_at=now(),
           state="pending", attempts=0, next_at=now())
