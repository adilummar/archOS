-- Firm business step 3a (docs/FIRM_BUSINESS_PLAN.md): the firm's own invoices to its clients.
--  1. InvoiceSettings: number prefix, SAC code, GST rate, payment terms and bank details. The seller's name, address, state and GSTIN come
--     from Company Details (Firm) and are copied into the invoice when it is issued.
--  2. Invoice: a draft can be changed or deleted. Issuing gives it the next number of the firm's series for that financial year
--     (PREFIX/26-27/0001) and locks it: after that it can only be cancelled. Cancelled invoices keep their number, so there are no gaps.
--  3. InvoiceLine: one payment of the schedule (whole) or a free line. A payment is on one invoice at a time; a cancelled invoice frees it.
-- A firm's permanent delete may remove issued invoices (archos.tenant_purge, platform role only), like the work-time history.
-- Idempotent; RLS firm_isolation and least-privilege grants included. Nothing existing changes.

CREATE TABLE IF NOT EXISTS "InvoiceSettings" (
  "firmId"      TEXT NOT NULL,
  "prefix"      TEXT NOT NULL DEFAULT '',
  "sacCode"     TEXT NOT NULL DEFAULT '',
  "gstRate"     DECIMAL(5,2) NOT NULL DEFAULT 18,
  "dueDays"     INTEGER NOT NULL DEFAULT 15,
  "paymentNote" TEXT NOT NULL DEFAULT '',
  "terms"       TEXT NOT NULL DEFAULT '',
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InvoiceSettings_pkey" PRIMARY KEY ("firmId"),
  CONSTRAINT "InvoiceSettings_format_check" CHECK (COALESCE(
    "prefix" ~ '^[A-Z0-9]{0,5}$' AND "sacCode" ~ '^(\d{4,8})?$' AND "gstRate" BETWEEN 0 AND 50 AND "dueDays" BETWEEN 0 AND 365
    AND length("paymentNote") <= 600 AND length("terms") <= 600, false))
);

CREATE TABLE IF NOT EXISTS "Invoice" (
  "id"            TEXT NOT NULL,
  "firmId"        TEXT NOT NULL,
  "projectId"     TEXT NOT NULL,
  "clientId"      TEXT,
  "status"        TEXT NOT NULL DEFAULT 'draft',
  "number"        TEXT,
  "financialYear" INTEGER,
  "sequence"      INTEGER,
  "invoiceDate"   TEXT NOT NULL,
  "dueDate"       TEXT NOT NULL,
  "seller"        JSONB,
  "buyerName"     TEXT NOT NULL,
  "buyerAddress"  TEXT NOT NULL DEFAULT '',
  "buyerGstin"    TEXT NOT NULL DEFAULT '',
  "buyerState"    TEXT NOT NULL DEFAULT '',
  "taxable"       DECIMAL(12,2) NOT NULL DEFAULT 0,
  "gstRate"       DECIMAL(5,2) NOT NULL DEFAULT 0,
  "cgst"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "sgst"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "igst"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "total"         DECIMAL(12,2) NOT NULL DEFAULT 0,
  "notes"         TEXT NOT NULL DEFAULT '',
  "createdById"   TEXT NOT NULL,
  "issuedById"    TEXT,
  "issuedAt"      TIMESTAMP(3),
  "cancelledById" TEXT,
  "cancelledAt"   TIMESTAMP(3),
  "cancelReason"  TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Invoice_format_check" CHECK (COALESCE(
    "status" IN ('draft', 'issued', 'cancelled')
    AND "invoiceDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "dueDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "dueDate" >= "invoiceDate"
    AND length(btrim("buyerName")) BETWEEN 1 AND 160 AND length("buyerAddress") <= 500 AND length("notes") <= 600
    AND "taxable" >= 0 AND "cgst" >= 0 AND "sgst" >= 0 AND "igst" >= 0 AND "total" = "taxable" + "cgst" + "sgst" + "igst"
    -- A draft has no number; an issued or cancelled invoice has all of it.
    AND CASE WHEN "status" = 'draft'
      THEN "number" IS NULL AND "financialYear" IS NULL AND "sequence" IS NULL AND "seller" IS NULL AND "issuedAt" IS NULL
      ELSE "number" IS NOT NULL AND "financialYear" IS NOT NULL AND "sequence" > 0 AND "seller" IS NOT NULL AND "issuedAt" IS NOT NULL
        AND "issuedById" IS NOT NULL AND "taxable" > 0 END
    AND ("status" <> 'cancelled' OR ("cancelledAt" IS NOT NULL AND length(btrim(COALESCE("cancelReason", ''))) BETWEEN 1 AND 300)), false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_id_firmId_key" ON "Invoice"("id", "firmId");
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_firmId_financialYear_sequence_key" ON "Invoice"("firmId", "financialYear", "sequence");
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_firmId_number_key" ON "Invoice"("firmId", "number");
CREATE INDEX IF NOT EXISTS "Invoice_firmId_status_idx" ON "Invoice"("firmId", "status");
CREATE INDEX IF NOT EXISTS "Invoice_projectId_idx" ON "Invoice"("projectId");
CREATE INDEX IF NOT EXISTS "Invoice_clientId_idx" ON "Invoice"("clientId");

CREATE TABLE IF NOT EXISTS "InvoiceLine" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "invoiceId"   TEXT NOT NULL,
  "milestoneId" TEXT,
  "order"       INTEGER NOT NULL,
  "description" TEXT NOT NULL,
  "amount"      DECIMAL(12,2) NOT NULL,
  CONSTRAINT "InvoiceLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InvoiceLine_format_check" CHECK (COALESCE(length(btrim("description")) BETWEEN 1 AND 300 AND "amount" > 0, false))
);
CREATE INDEX IF NOT EXISTS "InvoiceLine_invoiceId_order_idx" ON "InvoiceLine"("invoiceId", "order");
CREATE INDEX IF NOT EXISTS "InvoiceLine_milestoneId_idx" ON "InvoiceLine"("milestoneId");
CREATE INDEX IF NOT EXISTS "InvoiceLine_firmId_idx" ON "InvoiceLine"("firmId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('InvoiceSettings', 'InvoiceSettings_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Invoice', 'Invoice_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    -- A project or client with an issued invoice cannot be deleted (a draft goes first, in the service).
    ('Invoice', 'Invoice_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Invoice', 'Invoice_clientId_fkey', 'FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Invoice', 'Invoice_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Invoice', 'Invoice_issuedById_fkey', 'FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Invoice', 'Invoice_cancelledById_fkey', 'FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('InvoiceLine', 'InvoiceLine_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('InvoiceLine', 'InvoiceLine_invoiceId_fkey', 'FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    -- Deleting a payment of the schedule clears it from a draft or cancelled invoice; the line guard refuses it on an issued one.
    ('InvoiceLine', 'InvoiceLine_milestoneId_fkey', 'FOREIGN KEY ("milestoneId") REFERENCES "PaymentMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- An invoice is made as a draft of one of the firm's projects. A draft may change freely (issuing included); an issued invoice may only be
-- cancelled; a cancelled one never changes. Only a draft can be deleted, except in a firm's permanent delete.
CREATE OR REPLACE FUNCTION fn_invoice_guard() RETURNS trigger AS $$
DECLARE
  f text;
  cancel_fields text[] := ARRAY['status','cancelledAt','cancelledById','cancelReason','updatedAt'];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: invoices cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'draft' OR fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: an issued invoice cannot be deleted. Cancel it instead' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'draft' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: an invoice starts as a draft' USING ERRCODE = 'AW010';
    END IF;
    SELECT "firmId" INTO f FROM "Project" WHERE "id" = NEW."projectId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_FIRM: the project must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  ELSE
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."projectId" IS DISTINCT FROM OLD."projectId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_IMMUTABLE_FIELD: the project of an invoice cannot change' USING ERRCODE = 'AW010';
    END IF;
    IF OLD."status" = 'issued' AND NEW."status" = 'cancelled' AND (to_jsonb(OLD) - cancel_fields) = (to_jsonb(NEW) - cancel_fields) THEN
      RETURN NEW;
    END IF;
    IF OLD."status" <> 'draft' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: an issued invoice can only be cancelled' USING ERRCODE = 'AW010';
    END IF;
    IF NEW."status" = 'cancelled' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: a draft is deleted, not cancelled' USING ERRCODE = 'AW010';
    END IF;
  END IF;
  IF NEW."clientId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."clientId" IS DISTINCT FROM OLD."clientId") THEN
    SELECT "firmId" INTO f FROM "Client" WHERE "id" = NEW."clientId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_FIRM: the client must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Lines change only while their invoice is a draft. A payment of the schedule must be of the invoice's project and on no other invoice that
-- is not cancelled. When a payment is deleted, a cancelled invoice lets go of it (the line stays, without the link).
CREATE OR REPLACE FUNCTION fn_invoice_line_guard() RETURNS trigger AS $$
DECLARE
  inv record;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: invoice lines cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  SELECT "status", "firmId", "projectId" INTO inv FROM "Invoice" WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END;
  IF TG_OP = 'DELETE' THEN
    -- No invoice: it is being deleted right now (a draft, or the firm's permanent delete).
    IF inv IS NULL OR inv."status" = 'draft' OR fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: the lines of an issued invoice cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_IMMUTABLE_FIELD: a line stays on its invoice' USING ERRCODE = 'AW010';
    END IF;
    IF inv."status" = 'cancelled' AND NEW."milestoneId" IS NULL AND (to_jsonb(NEW) - 'milestoneId') = (to_jsonb(OLD) - 'milestoneId') THEN
      RETURN NEW;
    END IF;
  END IF;
  IF inv IS NULL OR inv."status" <> 'draft' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: the lines of an issued invoice cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF inv."firmId" IS DISTINCT FROM NEW."firmId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_FIRM: the line must belong to the same firm' USING ERRCODE = 'AW014';
  END IF;
  IF NEW."milestoneId" IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM "PaymentMilestone" WHERE "id" = NEW."milestoneId" AND "projectId" = inv."projectId") THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_MILESTONE: the payment must be of the same project' USING ERRCODE = 'AW014';
    END IF;
    IF EXISTS (SELECT 1 FROM "InvoiceLine" l JOIN "Invoice" i ON i."id" = l."invoiceId"
               WHERE l."milestoneId" = NEW."milestoneId" AND l."id" <> NEW."id" AND i."status" <> 'cancelled') THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_MILESTONE_TAKEN: this payment is already on another invoice' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS trg_invoice_guard ON "Invoice";
CREATE TRIGGER trg_invoice_guard BEFORE INSERT OR UPDATE OR DELETE ON "Invoice" FOR EACH ROW EXECUTE FUNCTION fn_invoice_guard();
DROP TRIGGER IF EXISTS trg_invoice_no_truncate ON "Invoice";
CREATE TRIGGER trg_invoice_no_truncate BEFORE TRUNCATE ON "Invoice" FOR EACH STATEMENT EXECUTE FUNCTION fn_invoice_guard();
DROP TRIGGER IF EXISTS trg_invoice_line_guard ON "InvoiceLine";
CREATE TRIGGER trg_invoice_line_guard BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceLine" FOR EACH ROW EXECUTE FUNCTION fn_invoice_line_guard();
DROP TRIGGER IF EXISTS trg_invoice_line_no_truncate ON "InvoiceLine";
CREATE TRIGGER trg_invoice_line_no_truncate BEFORE TRUNCATE ON "InvoiceLine" FOR EACH STATEMENT EXECUTE FUNCTION fn_invoice_line_guard();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['InvoiceSettings','Invoice','InvoiceLine'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
  -- Grants (roles absent from this cluster are skipped). What may be deleted or changed is decided by the guards above.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "InvoiceSettings", "Invoice", "InvoiceLine" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "InvoiceSettings", "Invoice", "InvoiceLine" TO %I', r);
    END IF;
  END LOOP;
END $$;
