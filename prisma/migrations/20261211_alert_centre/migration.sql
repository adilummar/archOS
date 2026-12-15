-- Alert Centre, step 1 (owner-approved plan docs/ALERT_CENTRE_PLAN.md, 2026-12-10).
--
-- Alerts themselves are NOT stored: they are computed from live data when read, and clear themselves when the condition ends.
-- Only two things are stored:
--  1. AlertRule: the firm's rule settings (on/off, fires after, threshold, severity, sent to). Missing rows = code defaults.
--     Only Admin edits them (enforced in the service).
--  2. AlertState: per person, per alert key: when it was read and until when it is snoozed. A person can only ever see or
--     change their OWN rows: a restrictive policy on app.current_user_id, on top of firm isolation.
--  3. Project."alertInactiveDays": optional per-project inactivity limit (NULL = the firm rule's default).
--
-- Idempotent (IF NOT EXISTS / pg_constraint checks). RLS + least-privilege grants on the new tables.

-- ─── 1. Firm alert rules ───────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "AlertRule" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "ruleKey"     TEXT NOT NULL,
  "enabled"     BOOLEAN NOT NULL DEFAULT true,
  "days"        INTEGER,
  "threshold"   INTEGER,
  "severity"    TEXT NOT NULL,
  "sentTo"      TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "updatedById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AlertRule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AlertRule_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AlertRule_format_check" CHECK (COALESCE(
    "ruleKey" ~ '^[a-z][a-z_]{2,39}$'
    AND "severity" IN ('update','warning','critical','done')
    AND ("days" IS NULL OR "days" BETWEEN 0 AND 365)
    AND ("threshold" IS NULL OR "threshold" BETWEEN 0 AND 1000)
    AND "sentTo" <@ ARRAY['assignee','team_lead','admin','creator']::TEXT[], false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "AlertRule_firmId_ruleKey_key" ON "AlertRule"("firmId", "ruleKey");

-- ─── 2. Per-person alert state ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "AlertState" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "alertKey"     TEXT NOT NULL,
  "readAt"       TIMESTAMP(3),
  "snoozedUntil" TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AlertState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AlertState_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AlertState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AlertState_format_check" CHECK (COALESCE(
    length("alertKey") BETWEEN 3 AND 300
    AND ("snoozedUntil" IS NULL OR "snoozedUntil" ~ '^\d{4}-\d{2}-\d{2}$'), false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "AlertState_firmId_userId_alertKey_key" ON "AlertState"("firmId", "userId", "alertKey");
CREATE INDEX IF NOT EXISTS "AlertState_userId_idx" ON "AlertState"("userId");

-- ─── 3. Per-project inactivity limit ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "alertInactiveDays" INTEGER;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Project_alertInactiveDays_check') THEN
    ALTER TABLE "Project" ADD CONSTRAINT "Project_alertInactiveDays_check" CHECK ("alertInactiveDays" IS NULL OR "alertInactiveDays" BETWEEN 1 AND 365);
  END IF;
END $$;

-- ─── Row-level security ─────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['AlertRule','AlertState'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
END $$;
-- Restrictive: combined with AND, so a row must be in the firm AND belong to the signed-in person.
DROP POLICY IF EXISTS "own_rows" ON "AlertState";
CREATE POLICY "own_rows" ON "AlertState" AS RESTRICTIVE FOR ALL
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));

-- ─── Least-privilege grants (roles absent from this cluster are skipped) ─────────────────────────────────────────────
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['AlertRule','AlertState'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
