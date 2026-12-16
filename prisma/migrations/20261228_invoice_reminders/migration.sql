-- Payment reminders (docs/FIRM_BUSINESS_PLAN.md step 3c, owner 2026-12-16): the app writes a ready reminder for WhatsApp or email and keeps
-- the day it was sent, so Finance can show "Reminded on 12 Dec". The app sends nothing itself.
--  InvoiceReminder: one row per invoice per reminder. Append-only for the app (no UPDATE or DELETE grant); the platform role removes them in a
--  firm's permanent delete. Only an issued invoice of the same firm can be reminded (guard below).
-- Additive only: one new table, nothing existing changes.
-- Rollback: DROP TABLE "InvoiceReminder"; DROP FUNCTION fn_invoice_reminder_guard();

CREATE TABLE IF NOT EXISTS "InvoiceReminder" (
  "id" TEXT NOT NULL,
  "firmId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "sentOn" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InvoiceReminder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InvoiceReminder_format_check" CHECK ("sentOn" ~ '^\d{4}-\d{2}-\d{2}$' AND "channel" IN ('whatsapp', 'email', 'other'))
);
CREATE INDEX IF NOT EXISTS "InvoiceReminder_invoiceId_idx" ON "InvoiceReminder"("invoiceId");
CREATE INDEX IF NOT EXISTS "InvoiceReminder_firmId_idx" ON "InvoiceReminder"("firmId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('InvoiceReminder_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('InvoiceReminder_invoiceId_fkey', 'FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('InvoiceReminder_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS t(cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE "InvoiceReminder" ADD CONSTRAINT %I %s', c.cname, c.def);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fn_invoice_reminder_guard() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Invoice" WHERE "id" = NEW."invoiceId" AND "firmId" = NEW."firmId" AND "status" = 'issued') THEN
    RAISE EXCEPTION 'ARCHOS_ERR:REMINDER_INVOICE: only an issued invoice of the same firm can be reminded' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_invoice_reminder_guard ON "InvoiceReminder";
CREATE TRIGGER trg_invoice_reminder_guard BEFORE INSERT ON "InvoiceReminder" FOR EACH ROW EXECUTE FUNCTION fn_invoice_reminder_guard();

DO $$
DECLARE r text;
BEGIN
  ALTER TABLE "InvoiceReminder" ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "firm_isolation" ON "InvoiceReminder";
  CREATE POLICY "firm_isolation" ON "InvoiceReminder" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));
  -- Grants (roles absent from this cluster are skipped).
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "InvoiceReminder" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT ON TABLE "InvoiceReminder" TO %I', r);
    END IF;
  END LOOP;
  -- The platform role removes everything of a firm in its permanent delete.
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT DELETE ON TABLE "InvoiceReminder" TO %I', r);
    END IF;
  END LOOP;
END $$;
