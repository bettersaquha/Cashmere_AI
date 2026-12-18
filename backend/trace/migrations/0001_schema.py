from django.conf import settings
from django.db import migrations

# Keep the supplied V1.5 DDL intact, leaving the transaction to Django.
source = settings.ROOT / "docs/specs/芯元织造-V1.5-数据库审计与性能评测/01-V1.5-空库建表.sql"
sql = source.read_text(encoding="utf-8-sig").split("BEGIN;", 1)[1].rsplit("COMMIT;", 1)[0]


class Migration(migrations.Migration):
    initial = True
    dependencies = []
    # Restore Django's schema before its migration recorder runs in this transaction.
    operations = [migrations.RunSQL([sql, "SET LOCAL search_path TO public, cashmere"])]
