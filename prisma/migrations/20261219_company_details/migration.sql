-- A firm's company details (Settings > Company Details, owner request 2026-12-11): what is printed on invoices made out to the firm.
-- "gstin" already exists on "Firm". The tenant role's table grants and the firm_isolation policy on "Firm" cover the new columns.
-- Adds columns only, with empty defaults. Idempotent.
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "legalName"         TEXT NOT NULL DEFAULT '';
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "registeredAddress" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "stateCode"         TEXT NOT NULL DEFAULT '';
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "pan"               TEXT NOT NULL DEFAULT '';
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "billingEmail"      TEXT NOT NULL DEFAULT '';
