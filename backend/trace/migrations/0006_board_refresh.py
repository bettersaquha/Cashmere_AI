from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("trace", "0005_staff_access")]
    operations = [migrations.RunSQL("""
        CREATE INDEX ix_board_pending ON cashmere.outbox(scope_id, occurred_at, id)
            WHERE state='pending';
        CREATE INDEX ix_board_hours ON cashmere.outbox(scope_id, occurred_at)
            WHERE kind='visit' AND state='done';
        CREATE INDEX ix_board_sales ON cashmere.sale_item(scope_id, sold_at) INCLUDE (region)
            WHERE state='sold';

        -- A committed change invalidates just the affected round's panel cache.
        CREATE TABLE cashmere.board_dirty (scope_id bigint PRIMARY KEY);
        CREATE FUNCTION cashmere.mark_board_dirty() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP <> 'INSERT' THEN
                INSERT INTO cashmere.board_dirty VALUES (OLD.scope_id) ON CONFLICT DO NOTHING;
            END IF;
            IF TG_OP <> 'DELETE' THEN
                INSERT INTO cashmere.board_dirty VALUES (NEW.scope_id) ON CONFLICT DO NOTHING;
            END IF;
            RETURN NULL;
        END $$;
        CREATE TRIGGER dirty_lot AFTER INSERT OR DELETE OR UPDATE OF kind,scope_id ON cashmere.lot
            FOR EACH ROW EXECUTE FUNCTION cashmere.mark_board_dirty();
        CREATE TRIGGER dirty_check AFTER INSERT OR DELETE OR UPDATE OF result,scope_id ON cashmere.inspection
            FOR EACH ROW EXECUTE FUNCTION cashmere.mark_board_dirty();
        CREATE TRIGGER dirty_receipt AFTER INSERT OR DELETE OR UPDATE OF state,scope_id ON cashmere.receipt
            FOR EACH ROW EXECUTE FUNCTION cashmere.mark_board_dirty();
        CREATE TRIGGER dirty_line AFTER INSERT OR DELETE OR UPDATE ON cashmere.receipt_line
            FOR EACH ROW EXECUTE FUNCTION cashmere.mark_board_dirty();
        INSERT INTO cashmere.board_dirty SELECT id FROM cashmere.scope WHERE active;
    """, """
        DROP TRIGGER dirty_lot ON cashmere.lot;
        DROP TRIGGER dirty_check ON cashmere.inspection;
        DROP TRIGGER dirty_receipt ON cashmere.receipt;
        DROP TRIGGER dirty_line ON cashmere.receipt_line;
        DROP FUNCTION cashmere.mark_board_dirty();
        DROP TABLE cashmere.board_dirty;
        DROP INDEX cashmere.ix_board_pending, cashmere.ix_board_hours, cashmere.ix_board_sales;
    """)]
