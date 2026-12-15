-- Firm business step 3b (docs/FIRM_BUSINESS_PLAN.md): money received, TDS, advances and credit notes.
--  1. Receipt: money a client paid for a project (amount received + TDS the client kept back). Numbered RC/26-27/0001 per firm and financial
--     year when it is made, locked from then on: it can only be cancelled (with a reason, keeping its number) and its "TDS certificate
--     received" tick can change. The part not used on invoices is the project's advance.
--  2. ReceiptAllocation: how much of a receipt settles which invoice of the same project. Append-only: a negative row gives money back to the
--     receipt (an advance again), for example when a credit note lowers an invoice that was already paid. A cancelled receipt counts for nothing.
--  3. CreditNote: lowers an issued invoice (CN/26-27/0001, GST in the same proportion). Never changed or deleted.
-- An issued invoice that has money or a credit note on it can no longer be cancelled.
-- A firm's permanent delete may remove all of it (fn_work_session_purge_allowed, platform role only), like the invoices.
-- Idempotent; RLS firm_isolation and least-privilege grants included. Nothing existing changes.

CREATE TABLE IF NOT EXISTS "Receipt" (
  "id"             TEXT NOT NULL,
  "firmId"         TEXT NOT NULL,
  "projectId"      TEXT NOT NULL,
  "clientId"       TEXT,
  "status"         TEXT NOT NULL DEFAULT 'issued',
  "number"         TEXT NOT NULL,
  "financialYear"  INTEGER NOT NULL,
  "sequence"       INTEGER NOT NULL,
  "receivedOn"     TEXT NOT NULL,
  "payerName"      TEXT NOT NULL,
  "amount"         DECIMAL(12,2) NOT NULL DEFAULT 0,
  "tds"            DECIMAL(12,2) NOT NULL DEFAULT 0,
  "method"         TEXT NOT NULL,
  "reference"      TEXT NOT NULL DEFAULT '',
  "note"           TEXT NOT NULL DEFAULT '',
  "seller"         JSONB NOT NULL,
  "tdsCertificate" BOOLEAN NOT NULL DEFAULT false,
  "createdById"    TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledById"  TEXT,
  "cancelledAt"    TIMESTAMP(3),
  "cancelReason"   TEXT,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Receipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Receipt_format_check" CHECK (COALESCE(
    "status" IN ('issued', 'cancelled') AND "receivedOn" ~ '^\d{4}-\d{2}-\d{2}$' AND "sequence" > 0
    AND length(btrim("payerName")) BETWEEN 1 AND 160 AND length("reference") <= 80 AND length("note") <= 300
    AND "method" IN ('bank', 'upi', 'cheque', 'cash', 'card', 'other')
    AND "amount" >= 0 AND "tds" >= 0 AND "amount" + "tds" > 0
    AND ("status" <> 'cancelled' OR ("cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND length(btrim(COALESCE("cancelReason", ''))) BETWEEN 1 AND 300)), false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "Receipt_id_firmId_key" ON "Receipt"("id", "firmId");
CREATE UNIQUE INDEX IF NOT EXISTS "Receipt_firmId_financialYear_sequence_key" ON "Receipt"("firmId", "financialYear", "sequence");
CREATE UNIQUE INDEX IF NOT EXISTS "Receipt_firmId_number_key" ON "Receipt"("firmId", "number");
CREATE INDEX IF NOT EXISTS "Receipt_projectId_idx" ON "Receipt"("projectId");
CREATE INDEX IF NOT EXISTS "Receipt_clientId_idx" ON "Receipt"("clientId");

CREATE TABLE IF NOT EXISTS "ReceiptAllocation" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "receiptId"   TEXT NOT NULL,
  "invoiceId"   TEXT NOT NULL,
  "amount"      DECIMAL(12,2) NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ReceiptAllocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReceiptAllocation_format_check" CHECK (COALESCE("amount" <> 0, false))
);
CREATE INDEX IF NOT EXISTS "ReceiptAllocation_receiptId_idx" ON "ReceiptAllocation"("receiptId");
CREATE INDEX IF NOT EXISTS "ReceiptAllocation_invoiceId_idx" ON "ReceiptAllocation"("invoiceId");
CREATE INDEX IF NOT EXISTS "ReceiptAllocation_firmId_idx" ON "ReceiptAllocation"("firmId");

CREATE TABLE IF NOT EXISTS "CreditNote" (
  "id"            TEXT NOT NULL,
  "firmId"        TEXT NOT NULL,
  "invoiceId"     TEXT NOT NULL,
  "projectId"     TEXT NOT NULL,
  "number"        TEXT NOT NULL,
  "financialYear" INTEGER NOT NULL,
  "sequence"      INTEGER NOT NULL,
  "noteDate"      TEXT NOT NULL,
  "reason"        TEXT NOT NULL,
  "taxable"       DECIMAL(12,2) NOT NULL,
  "gstRate"       DECIMAL(5,2) NOT NULL DEFAULT 0,
  "cgst"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "sgst"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "igst"          DECIMAL(12,2) NOT NULL DEFAULT 0,
  "total"         DECIMAL(12,2) NOT NULL,
  "seller"        JSONB NOT NULL,
  "createdById"   TEXT NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CreditNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CreditNote_format_check" CHECK (COALESCE(
    "noteDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "sequence" > 0 AND length(btrim("reason")) BETWEEN 1 AND 300
    AND "taxable" > 0 AND "cgst" >= 0 AND "sgst" >= 0 AND "igst" >= 0 AND "total" = "taxable" + "cgst" + "sgst" + "igst", false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "CreditNote_firmId_financialYear_sequence_key" ON "CreditNote"("firmId", "financialYear", "sequence");
CREATE UNIQUE INDEX IF NOT EXISTS "CreditNote_firmId_number_key" ON "CreditNote"("firmId", "number");
CREATE INDEX IF NOT EXISTS "CreditNote_invoiceId_idx" ON "CreditNote"("invoiceId");
CREATE INDEX IF NOT EXISTS "CreditNote_projectId_idx" ON "CreditNote"("projectId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Receipt', 'Receipt_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    -- A project or client with money received cannot be deleted.
    ('Receipt', 'Receipt_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Receipt', 'Receipt_clientId_fkey', 'FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Receipt', 'Receipt_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Receipt', 'Receipt_cancelledById_fkey', 'FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('ReceiptAllocation', 'ReceiptAllocation_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ReceiptAllocation', 'ReceiptAllocation_receiptId_fkey', 'FOREIGN KEY ("receiptId") REFERENCES "Receipt"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ReceiptAllocation', 'ReceiptAllocation_invoiceId_fkey', 'FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('ReceiptAllocation', 'ReceiptAllocation_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('CreditNote', 'CreditNote_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('CreditNote', 'CreditNote_invoiceId_fkey', 'FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('CreditNote', 'CreditNote_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('CreditNote', 'CreditNote_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- What an invoice has been settled with: money of receipts that are not cancelled, and its credit notes.
CREATE OR REPLACE FUNCTION fn_invoice_settled(inv_id text) RETURNS numeric AS $$
  SELECT COALESCE((SELECT sum(a."amount") FROM "ReceiptAllocation" a JOIN "Receipt" r ON r."id" = a."receiptId"
                   WHERE a."invoiceId" = inv_id AND r."status" = 'issued'), 0)
       + COALESCE((SELECT sum(c."total") FROM "CreditNote" c WHERE c."invoiceId" = inv_id), 0);
$$ LANGUAGE sql STABLE SET search_path = public, pg_catalog;

-- A receipt is made issued (numbered) and of a project of its firm. Afterwards only the cancel fields and the TDS certificate tick change;
-- a cancelled receipt changes only that tick. Never deleted, except in a firm's permanent delete.
CREATE OR REPLACE FUNCTION fn_receipt_guard() RETURNS trigger AS $$
DECLARE
  f text;
  cancel_fields text[] := ARRAY['status','cancelledAt','cancelledById','cancelReason','tdsCertificate','updatedAt'];
  tick_fields text[] := ARRAY['tdsCertificate','updatedAt'];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: receipts cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: a receipt cannot be deleted. Cancel it instead' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'issued' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: a receipt starts issued' USING ERRCODE = 'AW010';
    END IF;
    SELECT "firmId" INTO f FROM "Project" WHERE "id" = NEW."projectId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_FIRM: the project must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
    IF NEW."clientId" IS NOT NULL THEN
      SELECT "firmId" INTO f FROM "Client" WHERE "id" = NEW."clientId";
      IF f IS DISTINCT FROM NEW."firmId" THEN
        RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_FIRM: the client must belong to the same firm' USING ERRCODE = 'AW014';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(OLD) - tick_fields) = (to_jsonb(NEW) - tick_fields) THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'issued' AND NEW."status" = 'cancelled' AND (to_jsonb(OLD) - cancel_fields) = (to_jsonb(NEW) - cancel_fields) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: a receipt cannot be changed, only cancelled' USING ERRCODE = 'AW010';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Money goes from a receipt that is not cancelled to an issued invoice of the same project and firm. A receipt cannot give out more than it
-- holds, an invoice cannot take more than it is still worth, and no pair ever goes below zero. Rows are never changed or deleted.
CREATE OR REPLACE FUNCTION fn_receipt_allocation_guard() RETURNS trigger AS $$
DECLARE
  r record;
  i record;
  given numeric;
  pair numeric;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: receipt allocations cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- No receipt: it is being deleted right now (the firm's permanent delete).
    IF fn_work_session_purge_allowed() OR NOT EXISTS (SELECT 1 FROM "Receipt" WHERE "id" = OLD."receiptId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: money on an invoice is not removed. Cancel the receipt instead' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: money on an invoice cannot be changed' USING ERRCODE = 'AW010';
  END IF;
  SELECT "firmId", "projectId", "status", "amount" + "tds" AS worth INTO r FROM "Receipt" WHERE "id" = NEW."receiptId" FOR UPDATE;
  SELECT "firmId", "projectId", "status", "total" INTO i FROM "Invoice" WHERE "id" = NEW."invoiceId" FOR UPDATE;
  IF r IS NULL OR i IS NULL OR r."firmId" IS DISTINCT FROM NEW."firmId" OR i."firmId" IS DISTINCT FROM NEW."firmId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_FIRM: the receipt and the invoice must belong to the same firm' USING ERRCODE = 'AW014';
  END IF;
  IF r."projectId" IS DISTINCT FROM i."projectId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_PROJECT: money is used only on invoices of the same project' USING ERRCODE = 'AW014';
  END IF;
  IF r."status" <> 'issued' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_LOCKED: this receipt is cancelled' USING ERRCODE = 'AW010';
  END IF;
  IF NEW."amount" > 0 AND i."status" <> 'issued' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_INVOICE: money is used only on an issued invoice' USING ERRCODE = 'AW014';
  END IF;
  SELECT COALESCE(sum("amount"), 0) INTO pair FROM "ReceiptAllocation" WHERE "receiptId" = NEW."receiptId" AND "invoiceId" = NEW."invoiceId";
  IF pair + NEW."amount" < 0 THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_OVER: more money would come back than was used on this invoice' USING ERRCODE = 'AW014';
  END IF;
  SELECT COALESCE(sum("amount"), 0) INTO given FROM "ReceiptAllocation" WHERE "receiptId" = NEW."receiptId";
  IF given + NEW."amount" > r.worth THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_OVER: this receipt does not hold that much' USING ERRCODE = 'AW014';
  END IF;
  IF NEW."amount" > 0 AND fn_invoice_settled(NEW."invoiceId") + NEW."amount" > i."total" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:RECEIPT_OVER: that is more than this invoice still asks for' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- A credit note lowers an issued invoice of its firm and project, and all its credit notes together stay within the invoice's total.
CREATE OR REPLACE FUNCTION fn_credit_note_guard() RETURNS trigger AS $$
DECLARE
  i record;
  credited numeric;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CREDIT_NOTE_LOCKED: credit notes cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:CREDIT_NOTE_LOCKED: a credit note cannot be deleted' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CREDIT_NOTE_LOCKED: a credit note cannot be changed' USING ERRCODE = 'AW010';
  END IF;
  SELECT "firmId", "projectId", "status", "taxable", "total" INTO i FROM "Invoice" WHERE "id" = NEW."invoiceId" FOR UPDATE;
  IF i IS NULL OR i."firmId" IS DISTINCT FROM NEW."firmId" OR i."projectId" IS DISTINCT FROM NEW."projectId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CREDIT_NOTE_FIRM: the invoice must belong to the same firm and project' USING ERRCODE = 'AW014';
  END IF;
  IF i."status" <> 'issued' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CREDIT_NOTE_INVOICE: a credit note is made only for an issued invoice' USING ERRCODE = 'AW014';
  END IF;
  SELECT COALESCE(sum("taxable"), 0) INTO credited FROM "CreditNote" WHERE "invoiceId" = NEW."invoiceId";
  IF credited + NEW."taxable" > i."taxable" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CREDIT_NOTE_OVER: the credit notes would be more than the invoice' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- An issued invoice with money or a credit note on it is not cancelled: its credit note corrects it.
CREATE OR REPLACE FUNCTION fn_invoice_settled_cancel_guard() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'issued' AND NEW."status" = 'cancelled' AND fn_invoice_settled(NEW."id") > 0 THEN
    RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_SETTLED: this invoice has money or a credit note on it, so it cannot be cancelled' USING ERRCODE = 'AW010';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS trg_receipt_guard ON "Receipt";
CREATE TRIGGER trg_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON "Receipt" FOR EACH ROW EXECUTE FUNCTION fn_receipt_guard();
DROP TRIGGER IF EXISTS trg_receipt_no_truncate ON "Receipt";
CREATE TRIGGER trg_receipt_no_truncate BEFORE TRUNCATE ON "Receipt" FOR EACH STATEMENT EXECUTE FUNCTION fn_receipt_guard();
DROP TRIGGER IF EXISTS trg_receipt_allocation_guard ON "ReceiptAllocation";
CREATE TRIGGER trg_receipt_allocation_guard BEFORE INSERT OR UPDATE OR DELETE ON "ReceiptAllocation" FOR EACH ROW EXECUTE FUNCTION fn_receipt_allocation_guard();
DROP TRIGGER IF EXISTS trg_receipt_allocation_no_truncate ON "ReceiptAllocation";
CREATE TRIGGER trg_receipt_allocation_no_truncate BEFORE TRUNCATE ON "ReceiptAllocation" FOR EACH STATEMENT EXECUTE FUNCTION fn_receipt_allocation_guard();
DROP TRIGGER IF EXISTS trg_credit_note_guard ON "CreditNote";
CREATE TRIGGER trg_credit_note_guard BEFORE INSERT OR UPDATE OR DELETE ON "CreditNote" FOR EACH ROW EXECUTE FUNCTION fn_credit_note_guard();
DROP TRIGGER IF EXISTS trg_credit_note_no_truncate ON "CreditNote";
CREATE TRIGGER trg_credit_note_no_truncate BEFORE TRUNCATE ON "CreditNote" FOR EACH STATEMENT EXECUTE FUNCTION fn_credit_note_guard();
DROP TRIGGER IF EXISTS trg_invoice_settled_cancel_guard ON "Invoice";
CREATE TRIGGER trg_invoice_settled_cancel_guard BEFORE UPDATE ON "Invoice" FOR EACH ROW EXECUTE FUNCTION fn_invoice_settled_cancel_guard();

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Receipt','ReceiptAllocation','CreditNote'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
  -- Grants (roles absent from this cluster are skipped). What may be changed or deleted is decided by the guards above.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "Receipt", "ReceiptAllocation", "CreditNote" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE "Receipt", "ReceiptAllocation", "CreditNote" TO %I', r);
    END IF;
  END LOOP;
  -- The platform role removes everything of a firm in its permanent delete.
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT DELETE ON TABLE "Receipt", "ReceiptAllocation", "CreditNote" TO %I', r);
    END IF;
  END LOOP;
END $$;
