-- Meetings redesign step 3 (docs/MEETINGS_PLAN.md): action items agreed in a meeting.
--  1. MeetingActionItem: what was agreed, who does it (a staff member, the client or a consultant), by when, open / done,
--     and what it became (a Task or a Site issue) once converted.
--  2. MeetingActionItemReview: "reviewed in this meeting" ticks, so open items carry forward to later meetings of the project.
-- Same shape as SiteIssue / SiteIssueCheck (20261210). Idempotent; RLS firm_isolation and least-privilege grants included.

-- ─── 1. Action items ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MeetingActionItem" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "projectId"    TEXT NOT NULL,
  "meetingId"    TEXT,
  "title"        TEXT NOT NULL,
  "ownerKind"    TEXT NOT NULL DEFAULT 'staff',
  "ownerId"      TEXT,
  "ownerName"    TEXT,
  "dueDate"      TEXT,
  "status"       TEXT NOT NULL DEFAULT 'open',
  "doneAt"       TIMESTAMP(3),
  "doneById"     TEXT,
  "taskId"       TEXT,
  "siteIssueId"  TEXT,
  "createdById"  TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MeetingActionItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MeetingActionItem_format_check" CHECK (COALESCE(
    length(btrim("title")) BETWEEN 1 AND 300
    AND ("dueDate" IS NULL OR "dueDate" ~ '^\d{4}-\d{2}-\d{2}$')
    AND ("ownerName" IS NULL OR length(btrim("ownerName")) BETWEEN 1 AND 80), false)),
  -- A staff owner is a user; the client and consultants are names, not users (a consultant may carry a name).
  CONSTRAINT "MeetingActionItem_owner_check" CHECK (COALESCE(
    ("ownerKind" = 'staff' AND "ownerId" IS NOT NULL AND "ownerName" IS NULL)
    OR ("ownerKind" = 'client' AND "ownerId" IS NULL AND "ownerName" IS NULL)
    OR ("ownerKind" = 'consultant' AND "ownerId" IS NULL), false)),
  CONSTRAINT "MeetingActionItem_state_check" CHECK (COALESCE(
    ("status" = 'open' AND "doneAt" IS NULL AND "doneById" IS NULL AND "taskId" IS NULL AND "siteIssueId" IS NULL)
    OR ("status" = 'done' AND "doneAt" IS NOT NULL AND "doneById" IS NOT NULL AND NOT ("taskId" IS NOT NULL AND "siteIssueId" IS NOT NULL)), false))
);
CREATE INDEX IF NOT EXISTS "MeetingActionItem_firmId_projectId_status_idx" ON "MeetingActionItem"("firmId", "projectId", "status");
CREATE INDEX IF NOT EXISTS "MeetingActionItem_meetingId_idx" ON "MeetingActionItem"("meetingId");
CREATE INDEX IF NOT EXISTS "MeetingActionItem_ownerId_idx" ON "MeetingActionItem"("ownerId");
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingActionItem_id_firmId_key" ON "MeetingActionItem"("id", "firmId");
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingActionItem_taskId_key" ON "MeetingActionItem"("taskId") WHERE "taskId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingActionItem_siteIssueId_key" ON "MeetingActionItem"("siteIssueId") WHERE "siteIssueId" IS NOT NULL;

-- ─── 2. Reviewed-in-meeting ticks ───────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MeetingActionItemReview" (
  "itemId"       TEXT NOT NULL,
  "meetingId"    TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "reviewedById" TEXT NOT NULL,
  "reviewedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MeetingActionItemReview_pkey" PRIMARY KEY ("itemId", "meetingId")
);
CREATE INDEX IF NOT EXISTS "MeetingActionItemReview_meetingId_idx" ON "MeetingActionItemReview"("meetingId");

-- ─── Foreign keys. The meeting, task and issue an item points at can be deleted (cancelled meeting, deleted task), so those
--     are single-column SET NULL, with the trigger below pinning firm + project. ─────────────────────────────────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('MeetingActionItem', 'MeetingActionItem_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_project_firm_fkey', 'FOREIGN KEY ("projectId", "firmId") REFERENCES "Project"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_meetingId_fkey', 'FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_ownerId_fkey', 'FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_doneById_fkey', 'FOREIGN KEY ("doneById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_taskId_fkey', 'FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('MeetingActionItem', 'MeetingActionItem_siteIssueId_fkey', 'FOREIGN KEY ("siteIssueId") REFERENCES "SiteIssue"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('MeetingActionItemReview', 'MeetingActionItemReview_item_firm_fkey', 'FOREIGN KEY ("itemId", "firmId") REFERENCES "MeetingActionItem"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingActionItemReview', 'MeetingActionItemReview_meeting_firm_fkey', 'FOREIGN KEY ("meetingId", "firmId") REFERENCES "Meeting"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingActionItemReview', 'MeetingActionItemReview_reviewedById_fkey', 'FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- ─── Guards ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- An item's identity / project / creator never change; its meeting, task and issue belong to the same firm AND project;
-- a staff owner belongs to the firm. A review tick is for a meeting of the item's own project.
CREATE OR REPLACE FUNCTION fn_meeting_action_item_guard() RETURNS trigger AS $$
DECLARE rp text; rf text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR (NEW."meetingId" IS NOT NULL AND NEW."meetingId" IS DISTINCT FROM OLD."meetingId")) THEN
    RAISE EXCEPTION 'ARCHOS_ERR:ACTION_ITEM_IMMUTABLE_FIELD: identity, project and meeting of an action item cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF NEW."meetingId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."meetingId" IS DISTINCT FROM OLD."meetingId") THEN
    SELECT "projectId", "firmId" INTO rp, rf FROM "Meeting" WHERE "id" = NEW."meetingId";
    IF rp IS DISTINCT FROM NEW."projectId" OR rf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:ACTION_ITEM_PROJECT: the meeting must belong to the same project' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  IF NEW."taskId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."taskId" IS DISTINCT FROM OLD."taskId") THEN
    SELECT "projectId", "firmId" INTO rp, rf FROM "Task" WHERE "id" = NEW."taskId";
    IF rp IS DISTINCT FROM NEW."projectId" OR rf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:ACTION_ITEM_PROJECT: the task must belong to the same project' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  IF NEW."siteIssueId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."siteIssueId" IS DISTINCT FROM OLD."siteIssueId") THEN
    SELECT "projectId", "firmId" INTO rp, rf FROM "SiteIssue" WHERE "id" = NEW."siteIssueId";
    IF rp IS DISTINCT FROM NEW."projectId" OR rf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:ACTION_ITEM_PROJECT: the site issue must belong to the same project' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  IF NEW."ownerId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId") THEN
    SELECT "firmId" INTO rf FROM "User" WHERE "id" = NEW."ownerId";
    IF rf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:ACTION_ITEM_OWNER_FIRM: the owner must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_meeting_action_item_guard ON "MeetingActionItem";
CREATE TRIGGER trg_meeting_action_item_guard BEFORE INSERT OR UPDATE ON "MeetingActionItem" FOR EACH ROW EXECUTE FUNCTION fn_meeting_action_item_guard();

CREATE OR REPLACE FUNCTION fn_meeting_action_item_review_guard() RETURNS trigger AS $$
DECLARE ip text; mp text;
BEGIN
  SELECT "projectId" INTO ip FROM "MeetingActionItem" WHERE "id" = NEW."itemId";
  SELECT "projectId" INTO mp FROM "Meeting" WHERE "id" = NEW."meetingId";
  IF ip IS NULL OR mp IS DISTINCT FROM ip THEN
    RAISE EXCEPTION 'ARCHOS_ERR:ACTION_ITEM_PROJECT: an action item can only be reviewed in a meeting of its own project' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_meeting_action_item_review_guard ON "MeetingActionItemReview";
CREATE TRIGGER trg_meeting_action_item_review_guard BEFORE INSERT OR UPDATE ON "MeetingActionItemReview" FOR EACH ROW EXECUTE FUNCTION fn_meeting_action_item_review_guard();

-- ─── Row-level security ─────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['MeetingActionItem','MeetingActionItemReview'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
END $$;

-- ─── Least-privilege grants (roles absent from this cluster are skipped) ─────────────────────────────────────────────
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['MeetingActionItem','MeetingActionItemReview'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
