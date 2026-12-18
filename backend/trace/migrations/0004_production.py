from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("trace", "0003_source_label")]
    operations = [migrations.RunSQL("""
        ALTER TABLE cashmere.receipt ADD COLUMN handover_name text, ADD COLUMN proof text;
        ALTER TABLE cashmere.field_record
            DROP CONSTRAINT field_record_status_check,
            ADD CONSTRAINT field_record_status_check CHECK (status IN ('pending','approved','rejected')),
            ADD COLUMN details jsonb CHECK (jsonb_typeof(details)='object'),
            ADD COLUMN output_id bigint,
            ADD FOREIGN KEY (scope_id,output_id) REFERENCES cashmere.lot(scope_id,id);
        CREATE UNIQUE INDEX ux_field_output ON cashmere.field_record(scope_id,lot)
            WHERE details IS NOT NULL AND status<>'rejected';
        CREATE UNIQUE INDEX ux_field_order ON cashmere.field_record(scope_id,(details->>'order'))
            WHERE details ? 'order' AND status<>'rejected';
    """)]
