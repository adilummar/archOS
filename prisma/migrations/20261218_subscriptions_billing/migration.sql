-- Subscriptions and billing, step 3 (docs/SAAS_PLAN.md, owner go-ahead 2026-12-11).
--
--  1. Subscription: one row per firm. The state (trial, active, grace, read-only, suspended) is worked out from the dates on each
--     request (src/lib/subscription.ts), so no scheduler is needed. EXISTING FIRMS GET kind 'open' (no end date): this migration
--     locks nobody out.
--  2. BillingSettings: the seller's details printed on invoices (one row).
--  3. BillingInvoice: one row per invoice, unpaid / paid / cancelled. Numbers never repeat or skip within a financial year. An issued
--     invoice cannot be edited or deleted, only paid or cancelled (trigger). No foreign key to Firm on purpose: it outlives the firm.
--
-- Platform role only: tenant roles get no grant and there is no RLS policy.
-- Idempotent.

-- ─── 1. Subscription ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "Subscription" (
  "firmId"      TEXT NOT NULL,
  "kind"        TEXT NOT NULL DEFAULT 'open',
  "endsOn"      DATE,
  "cancelledAt" TIMESTAMP(3),
  "billName"    TEXT NOT NULL DEFAULT '',
  "billAddress" TEXT NOT NULL DEFAULT '',
  "billGstin"   TEXT NOT NULL DEFAULT '',
  "billState"   TEXT NOT NULL DEFAULT '',
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Subscription_pkey" PRIMARY KEY ("firmId"),
  CONSTRAINT "Subscription_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Subscription_kind_check" CHECK ("kind" IN ('open', 'trial', 'paid')),
  CONSTRAINT "Subscription_endsOn_check" CHECK (("kind" = 'open') = ("endsOn" IS NULL))
);
INSERT INTO "Subscription" ("firmId") SELECT f."id" FROM "Firm" f ON CONFLICT ("firmId") DO NOTHING;

-- ─── 2. Seller details ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "BillingSettings" (
  "id"            INTEGER NOT NULL DEFAULT 1,
  "legalName"     TEXT NOT NULL DEFAULT '',
  "address"       TEXT NOT NULL DEFAULT '',
  "stateCode"     TEXT NOT NULL DEFAULT '',
  "gstin"         TEXT NOT NULL DEFAULT '',
  "email"         TEXT NOT NULL DEFAULT '',
  "phone"         TEXT NOT NULL DEFAULT '',
  "sacCode"       TEXT NOT NULL DEFAULT '',
  "gstRate"       DECIMAL(5,2) NOT NULL DEFAULT 18,
  "invoicePrefix" TEXT NOT NULL DEFAULT 'ARC',
  "paymentNote"   TEXT NOT NULL DEFAULT '',
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingSettings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingSettings_one_row" CHECK ("id" = 1),
  CONSTRAINT "BillingSettings_gstRate_check" CHECK ("gstRate" >= 0 AND "gstRate" <= 50)
);
INSERT INTO "BillingSettings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

-- ─── 3. Invoices ────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "BillingInvoice" (
  "id"             TEXT NOT NULL,
  "number"         TEXT NOT NULL,
  "financialYear"  INTEGER NOT NULL,
  "sequence"       INTEGER NOT NULL,
  "issuedOn"       DATE NOT NULL,
  "firmId"         TEXT NOT NULL,
  "firmName"       TEXT NOT NULL,
  "planKey"        TEXT NOT NULL,
  "planName"       TEXT NOT NULL,
  "months"         INTEGER NOT NULL,
  "startsOn"       DATE NOT NULL,
  "endsOn"         DATE NOT NULL,
  "seller"         JSONB NOT NULL,
  "buyer"          JSONB NOT NULL,
  "taxable"        DECIMAL(12,2) NOT NULL,
  "gstRate"        DECIMAL(5,2) NOT NULL,
  "cgst"           DECIMAL(12,2) NOT NULL,
  "sgst"           DECIMAL(12,2) NOT NULL,
  "igst"           DECIMAL(12,2) NOT NULL,
  "total"          DECIMAL(12,2) NOT NULL,
  "status"         TEXT NOT NULL DEFAULT 'unpaid',
  "paidOn"         DATE,
  "amountReceived" DECIMAL(12,2),
  "method"         TEXT,
  "reference"      TEXT,
  "undo"           JSONB,
  "cancelledAt"    TIMESTAMP(3),
  "cancelReason"   TEXT,
  "createdBy"      TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingInvoice_status_check" CHECK ("status" IN ('unpaid', 'paid', 'cancelled')),
  CONSTRAINT "BillingInvoice_paid_check" CHECK ("status" <> 'paid' OR ("paidOn" IS NOT NULL AND "amountReceived" IS NOT NULL AND "method" IS NOT NULL)),
  CONSTRAINT "BillingInvoice_cancelled_check" CHECK (("status" = 'cancelled') = ("cancelledAt" IS NOT NULL)),
  CONSTRAINT "BillingInvoice_period_check" CHECK ("endsOn" >= "startsOn" AND "months" BETWEEN 1 AND 60),
  CONSTRAINT "BillingInvoice_total_check" CHECK ("taxable" >= 0 AND "total" = "taxable" + "cgst" + "sgst" + "igst")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BillingInvoice_number_key" ON "BillingInvoice"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "BillingInvoice_financialYear_sequence_key" ON "BillingInvoice"("financialYear", "sequence");
CREATE INDEX IF NOT EXISTS "BillingInvoice_firmId_startsOn_idx" ON "BillingInvoice"("firmId", "startsOn");

CREATE OR REPLACE FUNCTION fn_billing_invoice_guard() RETURNS trigger AS $$
DECLARE
  -- What may still change after an invoice is issued: its payment and its cancellation.
  open_fields text[] := ARRAY['status','paidOn','amountReceived','method','reference','undo','cancelledAt','cancelReason'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" <> 'cancelled'
       AND (to_jsonb(OLD) - open_fields) = (to_jsonb(NEW) - open_fields)
       AND (NEW."status" = 'cancelled' OR (OLD."status" = 'unpaid' AND NEW."status" = 'paid')) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'ARCHOS_ERR:INVOICE_LOCKED: an issued invoice can only be paid or cancelled';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS "trg_billing_invoice_guard" ON "BillingInvoice";
CREATE TRIGGER "trg_billing_invoice_guard" BEFORE UPDATE OR DELETE ON "BillingInvoice"
  FOR EACH ROW EXECUTE FUNCTION fn_billing_invoice_guard();
DROP TRIGGER IF EXISTS "trg_billing_invoice_no_truncate" ON "BillingInvoice";
CREATE TRIGGER "trg_billing_invoice_no_truncate" BEFORE TRUNCATE ON "BillingInvoice"
  FOR EACH STATEMENT EXECUTE FUNCTION fn_billing_invoice_guard();

-- ─── Grants (roles absent from this cluster are skipped) ────────────────────────────────────────────────────────────
ALTER TABLE "Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BillingInvoice" ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Subscription','BillingSettings','BillingInvoice'] LOOP
    FOREACH r IN ARRAY ARRAY['archos_app_role','archos_staging_app_role','archos_app','archos_runtime','archos_staging_runtime'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE %I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
