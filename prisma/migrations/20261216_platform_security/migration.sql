-- Super Admin security, step 1 (docs/SAAS_PLAN.md, owner go-ahead 2026-12-11).
--
--  1. PlatformAuditLog: what Super Admins did. No foreign key to Firm on purpose: the record must outlive a deleted firm.
--     Append-only (trigger), and invisible to the tenant role (RLS on, no policy, no grant).
--  2. User."mustChangePassword": the password was set by somebody else; the server refuses everything else until it is changed.
--  3. PlatformAdmin: session version (a password change signs out other devices) and two-step login.
--  4. The tenant role loses its access to PlatformAdmin (it could read the Super Admin password hashes; nothing in the app needs it).
--
-- Idempotent.

-- ─── 1. Audit log ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "PlatformAuditLog" (
  "id"         TEXT NOT NULL,
  "adminId"    TEXT,
  "adminEmail" TEXT NOT NULL,
  "action"     TEXT NOT NULL,
  "firmId"     TEXT,
  "firmName"   TEXT,
  "detail"     TEXT NOT NULL DEFAULT '',
  "ip"         TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformAuditLog_action_check" CHECK ("action" ~ '^[a-z][a-z_]{2,39}$')
);
CREATE INDEX IF NOT EXISTS "PlatformAuditLog_createdAt_idx" ON "PlatformAuditLog"("createdAt");
CREATE INDEX IF NOT EXISTS "PlatformAuditLog_firmId_createdAt_idx" ON "PlatformAuditLog"("firmId", "createdAt");

CREATE OR REPLACE FUNCTION fn_platform_audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ARCHOS_ERR:AUDIT_APPEND_ONLY: the platform audit log cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS "trg_platform_audit_append_only" ON "PlatformAuditLog";
CREATE TRIGGER "trg_platform_audit_append_only" BEFORE UPDATE OR DELETE ON "PlatformAuditLog"
  FOR EACH ROW EXECUTE FUNCTION fn_platform_audit_append_only();
DROP TRIGGER IF EXISTS "trg_platform_audit_no_truncate" ON "PlatformAuditLog";
CREATE TRIGGER "trg_platform_audit_no_truncate" BEFORE TRUNCATE ON "PlatformAuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION fn_platform_audit_append_only();

ALTER TABLE "PlatformAuditLog" ENABLE ROW LEVEL SECURITY;

-- ─── 2. Temporary passwords ─────────────────────────────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'User' AND column_name = 'mustChangePassword') THEN
    ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
    -- Admins of firms that never started setup still hold the temporary password they were given. Everybody else is left alone.
    UPDATE "User" u SET "mustChangePassword" = true
      FROM "Firm" f WHERE f."id" = u."firmId" AND f."onboardingState" = 'NOT_STARTED' AND u."role" = 'admin' AND u."passwordHash" IS NOT NULL;
  END IF;
END $$;

-- ─── 3. Super Admin sessions and two-step login ─────────────────────────────────────────────────────────────────────
ALTER TABLE "PlatformAdmin" ADD COLUMN IF NOT EXISTS "sessionVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "PlatformAdmin" ADD COLUMN IF NOT EXISTS "totpSecret" TEXT;          -- encrypted; in use only once totpEnabledAt is set
ALTER TABLE "PlatformAdmin" ADD COLUMN IF NOT EXISTS "totpEnabledAt" TIMESTAMP(3);
ALTER TABLE "PlatformAdmin" ADD COLUMN IF NOT EXISTS "totpLastStep" INTEGER;     -- a code works once
ALTER TABLE "PlatformAdmin" ADD COLUMN IF NOT EXISTS "recoveryCodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]; -- hashes, removed when used

-- ─── 4. Grants (roles absent from this cluster are skipped) ─────────────────────────────────────────────────────────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_staging_app_role','archos_app','archos_runtime','archos_staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "PlatformAuditLog" FROM %I', r);
    END IF;
  END LOOP;
  -- Platform first, so it never depends on a grant inherited from the tenant role.
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "PlatformAuditLog" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT ON TABLE "PlatformAuditLog" TO %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE "PlatformAdmin" TO %I', r);
    END IF;
  END LOOP;
  -- The app's login roles too: an environment may have granted them directly, next to the tenant role. Never the table owner.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_staging_app_role','archos_app','archos_runtime','archos_staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
       AND NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'PlatformAdmin' AND tableowner = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "PlatformAdmin" FROM %I', r);
    END IF;
  END LOOP;
END $$;
