"""Generate public static examples from a unique, disposable test database."""
import os
import sys
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["DJANGO_SETTINGS_MODULE"] = "core.settings"
if os.getenv("CASHMERE_CLOUD") == "1":
    raise RuntimeError("Local PostgreSQL only")
import django
django.setup()
from django.db import connection, transaction
from django.utils.timezone import localdate
from rest_framework.renderers import JSONRenderer
from trace import board, read, joint_demo, staff
from trace.api import field_records
from trace.db import one
from trace.management.commands.seed_dashboard import populate
from trace.seed import seed

def examples(name):
    if one("SELECT current_database() AS db")["db"] != name:
        raise RuntimeError("Expected isolated test database")
    scope = seed()
    s = scope["id"]
    for role, (_, employee, site) in staff.JOBS.items():
        staff.issue(role, role, employee, site)
    with transaction.atomic():
        joint_demo.populate(s, joint_demo.plan(localdate()))
    populate()
    populate(extra=True)
    board.tick()
    result = {"/ops": read.operations(scope)}
    for pub in result["/ops"]["publications"]:
        if pub["status"] != "published":
            continue
        code = pub["token"]
        path = "/public/items/" + code
        item = result[path] = read.public(scope, code)
        for report in item["reports"]:
            key = report["id"]
            result[path + "/reports/" + key] = read.public(scope, code, key)
    profiles = {}
    for role in staff.JOBS:
        account = one("SELECT id FROM staff_account WHERE subject_key=%s", role)
        actor, profile = staff.identity(s, account["id"])
        profiles[role] = field_records(scope, profile, actor)
    snapshot = board.snapshot(scope)
    # A published snapshot remains tied to its original business day.
    for view in (snapshot, result["/ops"]["metrics"]):
        view["is_historical"] = True
        if view.get("activity"):
            view["activity"]["is_historical"] = True
    return {"work": profiles, "business": result, "snapshot": snapshot}

if __name__ == "__main__":
    folder = ROOT / "deploy/pages/dist"
    folder.mkdir(parents=True, exist_ok=True)
    db = "test_pages_" + uuid4().hex
    connection.settings_dict["TEST"]["NAME"] = db
    connection.creation.create_test_db(autoclobber=False, verbosity=0)
    try:
        for key, data in examples(db).items():
            raw = JSONRenderer().render(data)
            (folder / (key + ".json")).write_bytes(raw)
            print(key, len(raw))
    finally:
        connection.close_pool()
        connection.creation.destroy_test_db(verbosity=0)
