-- Plans and the live-project limit, step 2 (docs/SAAS_PLAN.md, owner go-ahead 2026-12-11).
--
--  1. Plan: name, live-project limit and monthly price, edited by the Super Admin. "projectLimit" NULL = no limit.
--     Firm."planType" now points to a plan. The existing plans start WITHOUT a limit, so no existing firm is restricted by this migration.
--  2. Firm."projectLimitOverride": a limit agreed with one firm; it replaces the plan's limit.
--  3. A completed project is read-only: these triggers refuse every change to its work (reopen it first, which uses a slot).
--     Not blocked on purpose: the project row itself (reopening; the service decides), team membership, ending a running work session,
--     activity log, attendance.
--
-- Idempotent.

-- ─── 1. Plans ───────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "Plan" (
  "key"          TEXT NOT NULL,
  "name"         TEXT NOT NULL,
  "description"  TEXT NOT NULL DEFAULT '',
  "projectLimit" INTEGER,
  "monthlyPrice" DECIMAL(12,2),
  "isActive"     BOOLEAN NOT NULL DEFAULT true,
  "sortOrder"    INTEGER NOT NULL DEFAULT 0,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Plan_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "Plan_projectLimit_check" CHECK ("projectLimit" IS NULL OR "projectLimit" > 0),
  CONSTRAINT "Plan_monthlyPrice_check" CHECK ("monthlyPrice" IS NULL OR "monthlyPrice" >= 0)
);

INSERT INTO "Plan" ("key", "name", "description", "projectLimit", "sortOrder") VALUES
  ('trial',        'Free trial',   'Up to 3 live projects', 3, 10),
  ('starter',      'Starter',      '', NULL, 20),
  ('professional', 'Professional', '', NULL, 30),
  ('enterprise',   'Enterprise',   '', NULL, 40)
ON CONFLICT ("key") DO NOTHING;
-- Any other value a firm already carries becomes a plan too, so the foreign key below always holds.
INSERT INTO "Plan" ("key", "name", "sortOrder")
  SELECT DISTINCT f."planType", f."planType", 90 FROM "Firm" f
ON CONFLICT ("key") DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Firm_planType_fkey') THEN
    ALTER TABLE "Firm" ADD CONSTRAINT "Firm_planType_fkey"
      FOREIGN KEY ("planType") REFERENCES "Plan"("key") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "Firm_planType_idx" ON "Firm"("planType");

-- Firms may read plans (their own limit is worked out from one) and never change them.
ALTER TABLE "Plan" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "plan_read" ON "Plan";
CREATE POLICY "plan_read" ON "Plan" FOR SELECT USING (true);

-- ─── 2. Limit agreed with one firm ──────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "projectLimitOverride" INTEGER;
ALTER TABLE "Firm" DROP CONSTRAINT IF EXISTS "Firm_projectLimitOverride_check";
ALTER TABLE "Firm" ADD CONSTRAINT "Firm_projectLimitOverride_check" CHECK ("projectLimitOverride" IS NULL OR "projectLimitOverride" > 0);

-- ─── 3. Completed projects are read-only ────────────────────────────────────────────────────────────────────────────
-- TG_ARGV[0] says how the row leads to its project. A project that is already gone (cascade delete) blocks nothing.
CREATE OR REPLACE FUNCTION fn_completed_project_guard() RETURNS trigger AS $$
DECLARE
  r jsonb;
  v_status text;
BEGIN
  IF COALESCE(current_setting('archos.tenant_purge', true), '') <> 'on' THEN
    IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
    CASE TG_ARGV[0]
      WHEN 'project'   THEN SELECT p."status" INTO v_status FROM "Project" p WHERE p."id" = r->>'projectId';
      WHEN 'task'      THEN SELECT p."status" INTO v_status FROM "Task" x JOIN "Project" p ON p."id" = x."projectId" WHERE x."id" = r->>'taskId';
      WHEN 'meeting'   THEN SELECT p."status" INTO v_status FROM "Meeting" x JOIN "Project" p ON p."id" = x."projectId" WHERE x."id" = r->>'meetingId';
      WHEN 'siteVisit' THEN SELECT p."status" INTO v_status FROM "SiteVisit" x JOIN "Project" p ON p."id" = x."projectId" WHERE x."id" = r->>'siteVisitId';
      ELSE RAISE EXCEPTION 'fn_completed_project_guard: unknown link %', TG_ARGV[0];
    END CASE;
    IF v_status = 'completed' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:PROJECT_COMPLETED: the project is completed' USING ERRCODE = 'AW020';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DO $$
DECLARE
  g text[];
  guards text[][] := ARRAY[
    ['ProjectStage',            'project',   'INSERT OR UPDATE OR DELETE'],
    ['ProjectContractor',       'project',   'INSERT OR UPDATE OR DELETE'],
    ['Task',                    'project',   'INSERT OR UPDATE OR DELETE'],
    ['Subtask',                 'task',      'INSERT OR UPDATE OR DELETE'],
    ['TaskClientRevision',      'task',      'INSERT OR UPDATE'],
    ['TaskWorkSession',         'task',      'INSERT'],
    ['Meeting',                 'project',   'INSERT OR UPDATE OR DELETE'],
    ['MeetingAttendee',         'meeting',   'INSERT OR UPDATE OR DELETE'],
    ['MeetingActionItem',       'project',   'INSERT OR UPDATE OR DELETE'],
    ['MeetingActionItemReview', 'meeting',   'INSERT OR UPDATE OR DELETE'],
    ['SiteVisit',               'project',   'INSERT OR UPDATE OR DELETE'],
    ['SiteVisitAttendee',       'siteVisit', 'INSERT OR UPDATE OR DELETE'],
    ['SiteReport',              'project',   'INSERT OR UPDATE OR DELETE'],
    ['SiteIssue',               'project',   'INSERT OR UPDATE OR DELETE'],
    ['SiteIssueCheck',          'siteVisit', 'INSERT OR UPDATE OR DELETE']
  ];
BEGIN
  FOREACH g SLICE 1 IN ARRAY guards LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS "trg_completed_project_guard" ON %I', g[1]);
    EXECUTE format('CREATE TRIGGER "trg_completed_project_guard" BEFORE %s ON %I FOR EACH ROW EXECUTE FUNCTION fn_completed_project_guard(%L)', g[3], g[1], g[2]);
  END LOOP;
END $$;

-- ─── Grants (roles absent from this cluster are skipped; the table owner is not touched) ────────────────────────────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "Plan" FROM %I', r);
      EXECUTE format('GRANT SELECT ON TABLE "Plan" TO %I', r);
    END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "Plan" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE "Plan" TO %I', r);
    END IF;
  END LOOP;
END $$;
