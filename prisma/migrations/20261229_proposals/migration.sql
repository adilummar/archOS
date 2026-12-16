-- Firm business step 4 (docs/FIRM_BUSINESS_PLAN.md, owner decisions 2026-12-16): proposals (fee offers) to leads.
--  1. ProposalSettings: the firm's standard texts (scope, included, not included, terms) and how many days a proposal is valid. They fill in
--     every new proposal, which can then be changed.
--  2. Proposal: written for a lead by Admin or Accounts. A draft can be changed or deleted. "Mark as sent" gives it the next number of the
--     firm's series for that financial year (PR/26-27/0001), freezes the firm's details and locks it as revision R0. A change makes the next
--     revision (R1, R2) as a new draft with the same number; sending it marks the earlier one superseded. A sent proposal can only be marked
--     accepted or superseded, never edited or deleted. One draft and one accepted proposal per lead at most.
-- A firm's permanent delete may remove sent proposals (archos.tenant_purge, platform role only), like invoices.
-- Additive only: two new tables, nothing existing changes. Idempotent; RLS firm_isolation and least-privilege grants included.
-- Rollback: DROP TABLE "Proposal"; DROP TABLE "ProposalSettings"; DROP FUNCTION fn_proposal_guard();

CREATE TABLE IF NOT EXISTS "ProposalSettings" (
  "firmId"    TEXT NOT NULL,
  "scope"     TEXT NOT NULL DEFAULT '',
  "included"  TEXT NOT NULL DEFAULT '',
  "excluded"  TEXT NOT NULL DEFAULT '',
  "terms"     TEXT NOT NULL DEFAULT '',
  "validDays" INTEGER NOT NULL DEFAULT 30,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProposalSettings_pkey" PRIMARY KEY ("firmId"),
  CONSTRAINT "ProposalSettings_valid_check" CHECK ("validDays" BETWEEN 1 AND 365)
);

CREATE TABLE IF NOT EXISTS "Proposal" (
  "id"               TEXT NOT NULL,
  "firmId"           TEXT NOT NULL,
  "leadId"           TEXT NOT NULL,
  "status"           TEXT NOT NULL DEFAULT 'draft',
  "number"           TEXT,
  "financialYear"    INTEGER,
  "sequence"         INTEGER,
  "revision"         INTEGER NOT NULL DEFAULT 0,
  "title"            TEXT NOT NULL,
  "proposalDate"     TEXT NOT NULL,
  "validUntil"       TEXT NOT NULL,
  "clientName"       TEXT NOT NULL,
  "clientCompany"    TEXT NOT NULL DEFAULT '',
  "clientAddress"    TEXT NOT NULL DEFAULT '',
  "scope"            TEXT NOT NULL DEFAULT '',
  "included"         TEXT NOT NULL DEFAULT '',
  "excluded"         TEXT NOT NULL DEFAULT '',
  "terms"            TEXT NOT NULL DEFAULT '',
  "feeType"          TEXT NOT NULL DEFAULT 'fixed',
  "constructionCost" DECIMAL(14,2),
  "feePercent"       DECIMAL(5,2),
  "fee"              DECIMAL(12,2) NOT NULL DEFAULT 0,
  "gstRate"          DECIMAL(5,2) NOT NULL DEFAULT 0,
  "schedule"         JSONB NOT NULL DEFAULT '[]',
  "seller"           JSONB,
  "sentAt"           TIMESTAMP(3),
  "sentById"         TEXT,
  "acceptedOn"       TEXT,
  "acceptedHow"      TEXT,
  "acceptedNote"     TEXT NOT NULL DEFAULT '',
  "acceptedAt"       TIMESTAMP(3),
  "acceptedById"     TEXT,
  "createdById"      TEXT NOT NULL,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Proposal_status_check" CHECK ("status" IN ('draft', 'sent', 'superseded', 'accepted')),
  CONSTRAINT "Proposal_fee_check" CHECK (
    "feeType" IN ('fixed', 'percent') AND "fee" >= 0 AND "gstRate" >= 0 AND "gstRate" <= 28 AND "revision" >= 0
    AND ("feeType" = 'fixed' OR ("constructionCost" > 0 AND "feePercent" > 0 AND "feePercent" <= 100))
    AND jsonb_typeof("schedule") = 'array'
  ),
  CONSTRAINT "Proposal_dates_check" CHECK (
    "proposalDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "validUntil" ~ '^\d{4}-\d{2}-\d{2}$' AND "validUntil" >= "proposalDate"
    AND ("acceptedOn" IS NULL OR "acceptedOn" ~ '^\d{4}-\d{2}-\d{2}$')
    AND ("acceptedHow" IS NULL OR "acceptedHow" IN ('signed', 'email', 'whatsapp', 'other'))
  ),
  -- Sent, superseded and accepted proposals always carry their number and the firm's details.
  CONSTRAINT "Proposal_sent_check" CHECK ("status" = 'draft' OR ("number" IS NOT NULL AND "seller" IS NOT NULL AND "sentAt" IS NOT NULL AND "fee" > 0)),
  CONSTRAINT "Proposal_accepted_check" CHECK (("status" = 'accepted') = ("acceptedAt" IS NOT NULL AND "acceptedOn" IS NOT NULL AND "acceptedHow" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "Proposal_firmId_number_revision_key" ON "Proposal"("firmId", "number", "revision");
CREATE UNIQUE INDEX IF NOT EXISTS "Proposal_one_draft_per_lead" ON "Proposal"("leadId") WHERE "status" = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS "Proposal_one_accepted_per_lead" ON "Proposal"("leadId") WHERE "status" = 'accepted';
CREATE INDEX IF NOT EXISTS "Proposal_firmId_financialYear_sequence_idx" ON "Proposal"("firmId", "financialYear", "sequence");
CREATE INDEX IF NOT EXISTS "Proposal_leadId_idx" ON "Proposal"("leadId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('ProposalSettings', 'ProposalSettings_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Proposal', 'Proposal_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    -- Same firm as the lead, enforced by the key itself. A lead with proposals is not deleted by accident (lead.service removes drafts first).
    ('Proposal', 'Proposal_leadId_firmId_fkey', 'FOREIGN KEY ("leadId", "firmId") REFERENCES "Lead"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Proposal', 'Proposal_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Proposal', 'Proposal_sentById_fkey', 'FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Proposal', 'Proposal_acceptedById_fkey', 'FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS t(tname, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tname, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- A draft changes freely. Sending locks it; after that only the status moves on: sent -> superseded, or sent -> accepted with the day and how.
CREATE OR REPLACE FUNCTION fn_proposal_guard() RETURNS trigger AS $$
DECLARE
  moving text[] := ARRAY['status','acceptedOn','acceptedHow','acceptedNote','acceptedAt','acceptedById','updatedAt'];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PROPOSAL_LOCKED: proposals cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'draft' OR fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:PROPOSAL_LOCKED: a sent proposal cannot be deleted' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'draft' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:PROPOSAL_LOCKED: a proposal starts as a draft' USING ERRCODE = 'AW010';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."leadId" IS DISTINCT FROM OLD."leadId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PROPOSAL_IMMUTABLE_FIELD: a proposal stays with its lead' USING ERRCODE = 'AW010';
  END IF;
  IF OLD."status" = 'draft' THEN
    IF NEW."status" IN ('draft', 'sent') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:PROPOSAL_LOCKED: a draft is sent first' USING ERRCODE = 'AW010';
  END IF;
  IF OLD."status" = 'sent' AND NEW."status" IN ('superseded', 'accepted') AND (to_jsonb(OLD) - moving) = (to_jsonb(NEW) - moving) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ARCHOS_ERR:PROPOSAL_LOCKED: a sent proposal cannot change. Make a new revision instead' USING ERRCODE = 'AW010';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_proposal_guard ON "Proposal";
CREATE TRIGGER trg_proposal_guard BEFORE INSERT OR UPDATE OR DELETE ON "Proposal" FOR EACH ROW EXECUTE FUNCTION fn_proposal_guard();
DROP TRIGGER IF EXISTS trg_proposal_no_truncate ON "Proposal";
CREATE TRIGGER trg_proposal_no_truncate BEFORE TRUNCATE ON "Proposal" FOR EACH STATEMENT EXECUTE FUNCTION fn_proposal_guard();

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ProposalSettings', 'Proposal'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format('CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting(''app.current_firm_id'', true)) WITH CHECK ("firmId" = current_setting(''app.current_firm_id'', true))', t);
  END LOOP;
  -- Grants (roles absent from this cluster are skipped). Sent proposals are protected by the trigger, not by the grants.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "ProposalSettings", "Proposal" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ProposalSettings", "Proposal" TO %I', r);
    END IF;
  END LOOP;
END $$;
