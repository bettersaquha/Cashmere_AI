from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("trace", "0002_field_records")]
    operations = [migrations.RunSQL("ALTER TABLE cashmere.receipt ADD COLUMN source_label text")]
