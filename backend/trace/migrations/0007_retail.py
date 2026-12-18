from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("trace", "0006_board_refresh")]
    operations = [migrations.RunSQL("""
        ALTER TABLE cashmere.staff_account DROP CONSTRAINT staff_account_role_code_check,
            ADD CHECK (role_code IN ('herder','collector','factory','spinner','garment','retail'));
        ALTER TABLE cashmere.site ADD COLUMN is_store boolean NOT NULL DEFAULT false;
        CREATE UNIQUE INDEX ux_store_name ON cashmere.site(scope_id,name) WHERE is_store;
        ALTER TABLE cashmere.item ADD COLUMN store_id bigint,
            ADD COLUMN stock_state text CHECK(stock_state IN
                ('warehouse','transit','available','sold','returned','isolated')),
            ADD FOREIGN KEY(scope_id,store_id) REFERENCES cashmere.site(scope_id,id),
            ADD CHECK ((stock_state IS NULL OR stock_state='warehouse')=(store_id IS NULL));
        CREATE INDEX ix_store_items ON cashmere.item(scope_id,store_id) WHERE stock_state IS NOT NULL;
        ALTER TABLE cashmere.sale_item ADD COLUMN store_id bigint, ADD COLUMN operator_id bigint,
            ADD FOREIGN KEY(scope_id,store_id) REFERENCES cashmere.site(scope_id,id),
            ADD FOREIGN KEY(scope_id,operator_id) REFERENCES cashmere.actor(scope_id,id);
        ALTER TABLE cashmere.sale_return ADD COLUMN operator_id bigint, ADD COLUMN reason text,
            ADD FOREIGN KEY(scope_id,operator_id) REFERENCES cashmere.actor(scope_id,id);
        CREATE TABLE cashmere.transfer_order (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            scope_id bigint NOT NULL, code text NOT NULL, store_id bigint NOT NULL,
            status text NOT NULL CHECK (status IN ('sent','received','cancelled')),
            sent_by bigint NOT NULL, sent_at timestamptz NOT NULL DEFAULT now(),
            closed_by bigint, closed_at timestamptz, reason text,
            UNIQUE (scope_id,id), UNIQUE(scope_id,code),
            FOREIGN KEY(scope_id,store_id) REFERENCES cashmere.site(scope_id,id),
            FOREIGN KEY(scope_id,sent_by) REFERENCES cashmere.actor(scope_id,id),
            FOREIGN KEY(scope_id,closed_by) REFERENCES cashmere.actor(scope_id,id)
        );
        CREATE TABLE cashmere.transfer_line (
            scope_id bigint NOT NULL, transfer_id bigint NOT NULL, item_id bigint NOT NULL,
            PRIMARY KEY(scope_id,transfer_id,item_id),
            FOREIGN KEY(scope_id,transfer_id) REFERENCES cashmere.transfer_order(scope_id,id),
            FOREIGN KEY(scope_id,item_id) REFERENCES cashmere.item(scope_id,id)
        );
        CREATE TABLE cashmere.item_stock_entry (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            scope_id bigint NOT NULL, item_id bigint NOT NULL, store_id bigint NOT NULL,
            action text NOT NULL, prior_state text NOT NULL, next_state text NOT NULL,
            actor_id bigint NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
            document text, reason text,
            FOREIGN KEY(scope_id,item_id) REFERENCES cashmere.item(scope_id,id),
            FOREIGN KEY(scope_id,store_id) REFERENCES cashmere.site(scope_id,id),
            FOREIGN KEY(scope_id,actor_id) REFERENCES cashmere.actor(scope_id,id)
        );
        CREATE INDEX ix_store_history ON cashmere.item_stock_entry(scope_id,store_id,id DESC);
    """)]
