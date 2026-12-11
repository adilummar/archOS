-- Step 4 (docs/SAAS_PLAN.md): archive a firm before it can be deleted, and the Super Admin's notes about a firm.
--  1. Firm.archivedAt: an archived firm is always SUSPENDED, so every existing sign-in and API check already keeps it closed.
--  2. FirmNote: platform role only, like Subscription (RLS on, no policy, no tenant grant). Deleted with the firm.
-- Changes no existing row. Idempotent.
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
DO $$ BEGIN
  ALTER TABLE "Firm" ADD CONSTRAINT "Firm_archived_is_suspended" CHECK ("archivedAt" IS NULL OR "status" = 'SUSPENDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "FirmNote" (
  "id"        TEXT NOT NULL,
  "firmId"    TEXT NOT NULL,
  "text"      TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FirmNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FirmNote_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "FirmNote_firmId_createdAt_idx" ON "FirmNote"("firmId", "createdAt");
ALTER TABLE "FirmNote" ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_staging_app_role','archos_app','archos_runtime','archos_staging_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE "FirmNote" FROM %I', r); END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('GRANT SELECT, INSERT, DELETE ON TABLE "FirmNote" TO %I', r); END IF;
  END LOOP;
END $$;

-- 3. Deleting a firm for good, the dashboard and the data download read and empty every table of a firm (src/services/firm-data.ts).
--    The platform role usually has this already; stated here so it does not depend on how an environment was set up.
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY[
        'Firm','User','UserProfile','Client','Project','ProjectCategory','ProjectTemplate','TemplateStage','TemplateTask','TemplateSubtask',
        'ProjectStage','ProjectStaff','ProjectContractor','ProjectDraft','Task','Subtask','TaskRevision','TaskReviewCycle','TaskAssignmentOverride',
        'TaskClientRevision','TaskClientRevisionEvent','TaskWorkSession','TaskWorkSessionDeclaration','TaskWorkSessionAdjustment','TimeLog',
        'AttendanceSession','AttendanceWorkInterval','AttendanceCorrectionRequest','BreakRecord','TaskTimeSegment','LeaveRequest','FirmHoliday',
        'ActivityLog','AlertRule','AlertState','Meeting','MeetingType','MeetingAttendee','MeetingActionItem','MeetingActionItemReview',
        'MeetingMinutesRevision','MeetingScheduleChange','SiteVisit','SiteVisitType','SiteVisitAttendee','SiteVisitScheduleChange','SiteReport',
        'SiteIssue','SiteIssueCheck'
      ] LOOP
        EXECUTE format('GRANT SELECT, DELETE ON TABLE %I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
