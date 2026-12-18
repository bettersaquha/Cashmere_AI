from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [("trace", "0004_production")]
    operations = [migrations.RunSQL("""
        CREATE TABLE cashmere.staff_account (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            company_id bigint NOT NULL REFERENCES cashmere.company(id),
            subject_key text NOT NULL,
            display_name text NOT NULL,
            site_name text NOT NULL,
            role_code text NOT NULL CHECK (role_code IN ('herder','collector','factory')),
            enabled boolean NOT NULL DEFAULT true,
            code_digest text NOT NULL UNIQUE,
            UNIQUE (company_id,subject_key)
        );
        CREATE TABLE cashmere.staff_session (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            account_id bigint NOT NULL REFERENCES cashmere.staff_account(id),
            token_digest text NOT NULL UNIQUE,
            expires_at timestamptz NOT NULL,
            revoked_at timestamptz
        );
        CREATE INDEX ix_staff_sessions ON cashmere.staff_session(account_id);
    """)]
