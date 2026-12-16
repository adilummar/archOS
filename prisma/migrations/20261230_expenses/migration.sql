-- Firm business step 5 (docs/FIRM_BUSINESS_PLAN.md, owner decisions 2026-12-16): expenses, consultant payments, fixed costs, project profit.
--  1. Expense: anybody enters their own (date, project or office, type, amount, note). Admin or Accounts approves or rejects it, then marks
--     it paid back. An approved expense is locked (trigger): only "paid back" can still be set. One marked "charge to the client" can go on
--     an invoice of its project as a line, on one invoice at a time (cancelled invoices let go), like a payment of the schedule.
--  2. ConsultantPayment: money the firm paid a consultant for a project (Admin and Accounts). Counts in the project's profit.
--  3. FirmCost: the firm's fixed costs per month (rent, software, ...). Shown per month for the firm, not split over projects.
--  4. InvoiceLine.expenseId, and fn_invoice_line_guard learns about it (the rest of the function is unchanged).
-- A firm's permanent delete may remove approved expenses (archos.tenant_purge, platform role only), like invoices.
-- Additive: three new tables and one nullable column; one trigger function replaced with a superset. Idempotent; RLS and grants included.
-- Rollback: ALTER TABLE "InvoiceLine" DROP COLUMN "expenseId"; DROP TABLE "Expense", "ConsultantPayment", "FirmCost";
--           DROP FUNCTION fn_expense_guard(); then re-run fn_invoice_line_guard from 20261223_invoices.

CREATE TABLE IF NOT EXISTS "Expense" (
  "id"             TEXT NOT NULL,
  "firmId"         TEXT NOT NULL,
  "userId"         TEXT NOT NULL,
  "projectId"      TEXT,
  "category"       TEXT NOT NULL,
  "spentOn"        TEXT NOT NULL,
  "amount"         DECIMAL(12,2) NOT NULL,
  "note"           TEXT NOT NULL DEFAULT '',
  "chargeToClient" BOOLEAN NOT NULL DEFAULT false,
  "reimburse"      BOOLEAN NOT NULL DEFAULT true,
  "status"         TEXT NOT NULL DEFAULT 'submitted',
  "reviewedById"   TEXT,
  "reviewedAt"     TIMESTAMP(3),
  "rejectReason"   TEXT NOT NULL DEFAULT '',
  "paidBackOn"     TEXT,
  "paidBackAt"     TIMESTAMP(3),
  "paidBackById"   TEXT,
  "paidBackNote"   TEXT NOT NULL DEFAULT '',
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Expense_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Expense_check" CHECK (
    "status" IN ('submitted', 'approved', 'rejected') AND "amount" > 0
    AND "category" IN ('travel', 'site_visit', 'printing', 'materials', 'food', 'other')
    AND "spentOn" ~ '^\d{4}-\d{2}-\d{2}$' AND ("paidBackOn" IS NULL OR "paidBackOn" ~ '^\d{4}-\d{2}-\d{2}$')
    AND (NOT "chargeToClient" OR "projectId" IS NOT NULL)
    AND ("paidBackOn" IS NULL OR ("status" = 'approved' AND "reimburse"))
    AND ("status" <> 'rejected' OR "rejectReason" <> '')
  )
);
CREATE INDEX IF NOT EXISTS "Expense_firmId_status_idx" ON "Expense"("firmId", "status");
CREATE INDEX IF NOT EXISTS "Expense_userId_idx" ON "Expense"("userId");
CREATE INDEX IF NOT EXISTS "Expense_projectId_idx" ON "Expense"("projectId");

CREATE TABLE IF NOT EXISTS "ConsultantPayment" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "projectId"    TEXT NOT NULL,
  "contractorId" TEXT,
  "payee"        TEXT NOT NULL,
  "paidOn"       TEXT NOT NULL,
  "amount"       DECIMAL(12,2) NOT NULL,
  "note"         TEXT NOT NULL DEFAULT '',
  "createdById"  TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConsultantPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ConsultantPayment_check" CHECK ("amount" > 0 AND "paidOn" ~ '^\d{4}-\d{2}-\d{2}$' AND "payee" <> '')
);
CREATE INDEX IF NOT EXISTS "ConsultantPayment_projectId_idx" ON "ConsultantPayment"("projectId");
CREATE INDEX IF NOT EXISTS "ConsultantPayment_firmId_paidOn_idx" ON "ConsultantPayment"("firmId", "paidOn");

CREATE TABLE IF NOT EXISTS "FirmCost" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "month"       TEXT NOT NULL,
  "category"    TEXT NOT NULL,
  "amount"      DECIMAL(12,2) NOT NULL,
  "note"        TEXT NOT NULL DEFAULT '',
  "createdById" TEXT NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FirmCost_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FirmCost_check" CHECK ("amount" > 0 AND "month" ~ '^\d{4}-(0[1-9]|1[0-2])$' AND "category" IN ('rent', 'software', 'utilities', 'salaries', 'other'))
);
CREATE INDEX IF NOT EXISTS "FirmCost_firmId_month_idx" ON "FirmCost"("firmId", "month");

ALTER TABLE "InvoiceLine" ADD COLUMN IF NOT EXISTS "expenseId" TEXT;
CREATE INDEX IF NOT EXISTS "InvoiceLine_expenseId_idx" ON "InvoiceLine"("expenseId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Expense', 'Expense_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Expense', 'Expense_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Expense', 'Expense_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Expense', 'Expense_reviewedById_fkey', 'FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Expense', 'Expense_paidBackById_fkey', 'FOREIGN KEY ("paidBackById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('ConsultantPayment', 'ConsultantPayment_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ConsultantPayment', 'ConsultantPayment_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('ConsultantPayment', 'ConsultantPayment_contractorId_fkey', 'FOREIGN KEY ("contractorId") REFERENCES "ProjectContractor"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('ConsultantPayment', 'ConsultantPayment_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('FirmCost', 'FirmCost_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('FirmCost', 'FirmCost_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    -- An expense that was ever on an invoice line stays (it is approved, so it is never deleted by the app anyway).
    ('InvoiceLine', 'InvoiceLine_expenseId_fkey', 'FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS t(tname, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tname, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- Same firm for the person, the project, the consultant and the users who approve or pay back.
CREATE OR REPLACE FUNCTION fn_expense_guard() RETURNS trigger AS $$
DECLARE
  paying text[] := ARRAY['paidBackOn','paidBackAt','paidBackById','paidBackNote','updatedAt'];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EXPENSE_LOCKED: expenses cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'approved' OR fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:EXPENSE_LOCKED: an approved expense cannot be deleted' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."userId" IS DISTINCT FROM OLD."userId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:EXPENSE_IMMUTABLE_FIELD: an expense stays with its person' USING ERRCODE = 'AW010';
    END IF;
    IF OLD."status" = 'approved' THEN
      -- Paid back is set once; nothing else of an approved expense changes.
      IF NEW."status" = 'approved' AND OLD."paidBackOn" IS NULL AND (to_jsonb(OLD) - paying) = (to_jsonb(NEW) - paying) THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'ARCHOS_ERR:EXPENSE_LOCKED: an approved expense cannot change' USING ERRCODE = 'AW010';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = NEW."userId" AND "firmId" = NEW."firmId")
     OR (NEW."projectId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Project" WHERE "id" = NEW."projectId" AND "firmId" = NEW."firmId"))
     OR (NEW."reviewedById" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = NEW."reviewedById" AND "firmId" = NEW."firmId")) THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EXPENSE_FIRM: the person and the project must belong to the same firm' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_expense_guard ON "Expense";
CREATE TRIGGER trg_expense_guard BEFORE INSERT OR UPDATE OR DELETE ON "Expense" FOR EACH ROW EXECUTE FUNCTION fn_expense_guard();
DROP TRIGGER IF EXISTS trg_expense_no_truncate ON "Expense";
CREATE TRIGGER trg_expense_no_truncate BEFORE TRUNCATE ON "Expense" FOR EACH STATEMENT EXECUTE FUNCTION fn_expense_guard();

CREATE OR REPLACE FUNCTION fn_consultant_payment_guard() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Project" WHERE "id" = NEW."projectId" AND "firmId" = NEW."firmId")
     OR (NEW."contractorId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "ProjectContractor" WHERE "id" = NEW."contractorId" AND "projectId" = NEW."projectId")) THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CONSULTANT_FIRM: the project and the consultant must belong to the same firm and project' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_consultant_payment_guard ON "ConsultantPayment";
CREATE TRIGGER trg_consultant_payment_guard BEFORE INSERT OR UPDATE ON "ConsultantPayment" FOR EACH ROW EXECUTE FUNCTION fn_consultant_payment_guard();

-- The invoice line guard of 20261223, plus: an expense on a line must be approved, chargeable, of the invoice's project and on no other
-- invoice that is not cancelled.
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
  IF NEW."expenseId" IS NOT NULL THEN
    IF NEW."milestoneId" IS NOT NULL THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_EXPENSE: a line is a payment or an expense, not both' USING ERRCODE = 'AW014';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "Expense" WHERE "id" = NEW."expenseId" AND "projectId" = inv."projectId" AND "status" = 'approved' AND "chargeToClient") THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_EXPENSE: the expense must be approved, to be charged and of the same project' USING ERRCODE = 'AW014';
    END IF;
    IF EXISTS (SELECT 1 FROM "InvoiceLine" l JOIN "Invoice" i ON i."id" = l."invoiceId"
               WHERE l."expenseId" = NEW."expenseId" AND l."id" <> NEW."id" AND i."status" <> 'cancelled') THEN
      RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_EXPENSE_TAKEN: this expense is already on another invoice' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Expense', 'ConsultantPayment', 'FirmCost'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format('CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting(''app.current_firm_id'', true)) WITH CHECK ("firmId" = current_setting(''app.current_firm_id'', true))', t);
  END LOOP;
  -- Grants (roles absent from this cluster are skipped). Approved expenses are protected by the trigger, not by the grants.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "Expense", "ConsultantPayment", "FirmCost" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Expense", "ConsultantPayment", "FirmCost" TO %I', r);
    END IF;
  END LOOP;
END $$;
