-- Personal and employment details of a team member (employee id, department, employment type, notice flag, date of birth,
-- emergency contact, photo). ADDITIVE: one new tenant table; nothing existing is altered or dropped. Idempotent: safe to re-run.
-- Rollback: DROP TABLE "UserProfile" in a controlled maintenance step (the data in it would be lost).

CREATE TABLE IF NOT EXISTS "UserProfile" (
  "userId"                TEXT NOT NULL,
  "firmId"                TEXT NOT NULL,
  "employeeId"            TEXT,
  "department"            TEXT,
  "employmentType"        TEXT,
  "onNotice"              BOOLEAN NOT NULL DEFAULT false,
  "dateOfBirth"           TEXT,
  "emergencyContactName"  TEXT,
  "emergencyContactPhone" TEXT,
  "photo"                 TEXT,
  "createdAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"             TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("userId")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserProfile_firmId_employeeId_key" ON "UserProfile"("firmId", "employeeId");
CREATE INDEX IF NOT EXISTS "UserProfile_firmId_idx" ON "UserProfile"("firmId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserProfile_userId_fkey') THEN
    ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── Row-level security (same firm_isolation policy as every tenant table) ────────────────────────────────────────────
ALTER TABLE "UserProfile" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "UserProfile";
CREATE POLICY "firm_isolation" ON "UserProfile" FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- ─── Least-privilege grants (roles absent from this cluster are skipped; the table OWNER is not touched) ─────────────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "UserProfile" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "UserProfile" TO %I', r);
    END IF;
  END LOOP;
END $$;
