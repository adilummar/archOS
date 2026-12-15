-- Meetings, site visits and site reports (database-backed replacement for the Zustand mock stores).
-- Meetings and site visits are SEPARATE records. Both can be scheduled in advance: scheduled -> held | cancelled (final).
-- ADDITIVE: seven new tables + one unique index on "Project"("id","firmId") (used by composite foreign keys). Nothing existing
-- is altered or dropped. Idempotent: safe to re-run.
-- Depends on 20261118_work_session_guards (fn_work_session_purge_allowed, fn_forbid_history_truncate).
-- Rollback: DROP TABLE the seven tables (children first), the fn_event_* / fn_*_attendee_guard / fn_site_report_guard
-- functions and the "Project_id_firmId_key" index, in a controlled maintenance step.
--
-- NOTE on CHECK constraints: a CHECK passes when it evaluates to NULL, so every one is wrapped in COALESCE(..., false).

-- ─── Project: unique (id, firmId) so child tables can use a composite FK that pins the SAME firm ─────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "Project_id_firmId_key" ON "Project"("id", "firmId");

-- ─── Meeting ─────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "Meeting" (
  "id"              TEXT NOT NULL,
  "firmId"          TEXT NOT NULL,
  "projectId"       TEXT NOT NULL,
  "title"           TEXT NOT NULL,
  "date"            TEXT NOT NULL,
  "time"            TEXT NOT NULL,
  "startsAt"        TIMESTAMP(3) NOT NULL,
  "durationMinutes" INTEGER NOT NULL DEFAULT 60,
  "mode"            TEXT NOT NULL,
  "location"        TEXT,
  "meetingLink"     TEXT,
  "clientAttending" BOOLEAN NOT NULL DEFAULT false,
  "agenda"          TEXT,
  "outcome"         TEXT,
  "expenseNote"     TEXT,
  "status"          TEXT NOT NULL DEFAULT 'scheduled',
  "heldAt"          TIMESTAMP(3),
  "heldById"        TEXT,
  "cancelledAt"     TIMESTAMP(3),
  "cancelledById"   TEXT,
  "cancelReason"    TEXT,
  "createdById"     TEXT NOT NULL,
  "sourceRef"       TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Meeting_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Meeting_status_check" CHECK (COALESCE("status" IN ('scheduled','held','cancelled'), false)),
  CONSTRAINT "Meeting_mode_check" CHECK (COALESCE("mode" IN ('in_person','phone','google_meet','teams'), false)),
  CONSTRAINT "Meeting_format_check" CHECK (COALESCE(
    length(btrim("title")) >= 1
    AND "date" ~ '^\d{4}-\d{2}-\d{2}$'
    AND "time" ~ '^([01]\d|2[0-3]):[0-5]\d$'
    AND "durationMinutes" BETWEEN 5 AND 1440, false)),
  -- state machine: each status carries exactly its own columns
  CONSTRAINT "Meeting_state_check" CHECK (COALESCE(
    ("status" = 'scheduled' AND "heldAt" IS NULL AND "heldById" IS NULL AND "cancelledAt" IS NULL AND "cancelledById" IS NULL AND "cancelReason" IS NULL)
    OR ("status" = 'held' AND "heldAt" IS NOT NULL AND "heldById" IS NOT NULL AND "cancelledAt" IS NULL AND "cancelledById" IS NULL AND "cancelReason" IS NULL)
    OR ("status" = 'cancelled' AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancelReason" IS NOT NULL
        AND length(regexp_replace("cancelReason", '\s', '', 'g')) >= 10 AND "heldAt" IS NULL AND "heldById" IS NULL), false))
);
CREATE INDEX IF NOT EXISTS "Meeting_firmId_projectId_date_idx" ON "Meeting"("firmId", "projectId", "date");
CREATE INDEX IF NOT EXISTS "Meeting_firmId_status_date_idx" ON "Meeting"("firmId", "status", "date");
CREATE UNIQUE INDEX IF NOT EXISTS "Meeting_firmId_sourceRef_key" ON "Meeting"("firmId", "sourceRef") WHERE "sourceRef" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "Meeting_id_firmId_key" ON "Meeting"("id", "firmId");

-- ─── Site visit ──────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "SiteVisit" (
  "id"              TEXT NOT NULL,
  "firmId"          TEXT NOT NULL,
  "projectId"       TEXT NOT NULL,
  "purpose"         TEXT NOT NULL,
  "date"            TEXT NOT NULL,
  "time"            TEXT NOT NULL,
  "startsAt"        TIMESTAMP(3) NOT NULL,
  "durationMinutes" INTEGER NOT NULL DEFAULT 120,
  "location"        TEXT,
  "clientAttending" BOOLEAN NOT NULL DEFAULT false,
  "agenda"          TEXT,
  "observations"    TEXT,
  "status"          TEXT NOT NULL DEFAULT 'scheduled',
  "heldAt"          TIMESTAMP(3),
  "heldById"        TEXT,
  "cancelledAt"     TIMESTAMP(3),
  "cancelledById"   TEXT,
  "cancelReason"    TEXT,
  "createdById"     TEXT NOT NULL,
  "sourceRef"       TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SiteVisit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SiteVisit_status_check" CHECK (COALESCE("status" IN ('scheduled','held','cancelled'), false)),
  CONSTRAINT "SiteVisit_format_check" CHECK (COALESCE(
    length(btrim("purpose")) >= 1
    AND "date" ~ '^\d{4}-\d{2}-\d{2}$'
    AND "time" ~ '^([01]\d|2[0-3]):[0-5]\d$'
    AND "durationMinutes" BETWEEN 5 AND 1440, false)),
  CONSTRAINT "SiteVisit_state_check" CHECK (COALESCE(
    ("status" = 'scheduled' AND "heldAt" IS NULL AND "heldById" IS NULL AND "cancelledAt" IS NULL AND "cancelledById" IS NULL AND "cancelReason" IS NULL)
    OR ("status" = 'held' AND "heldAt" IS NOT NULL AND "heldById" IS NOT NULL AND "cancelledAt" IS NULL AND "cancelledById" IS NULL AND "cancelReason" IS NULL)
    OR ("status" = 'cancelled' AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancelReason" IS NOT NULL
        AND length(regexp_replace("cancelReason", '\s', '', 'g')) >= 10 AND "heldAt" IS NULL AND "heldById" IS NULL), false))
);
CREATE INDEX IF NOT EXISTS "SiteVisit_firmId_projectId_date_idx" ON "SiteVisit"("firmId", "projectId", "date");
CREATE INDEX IF NOT EXISTS "SiteVisit_firmId_status_date_idx" ON "SiteVisit"("firmId", "status", "date");
CREATE UNIQUE INDEX IF NOT EXISTS "SiteVisit_firmId_sourceRef_key" ON "SiteVisit"("firmId", "sourceRef") WHERE "sourceRef" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "SiteVisit_id_firmId_key" ON "SiteVisit"("id", "firmId");

-- ─── Attendees (parent-isolated) ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MeetingAttendee" (
  "meetingId" TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "attended"  BOOLEAN,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MeetingAttendee_pkey" PRIMARY KEY ("meetingId", "userId")
);
CREATE INDEX IF NOT EXISTS "MeetingAttendee_userId_idx" ON "MeetingAttendee"("userId");

CREATE TABLE IF NOT EXISTS "SiteVisitAttendee" (
  "siteVisitId" TEXT NOT NULL,
  "userId"      TEXT NOT NULL,
  "attended"    BOOLEAN,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SiteVisitAttendee_pkey" PRIMARY KEY ("siteVisitId", "userId")
);
CREATE INDEX IF NOT EXISTS "SiteVisitAttendee_userId_idx" ON "SiteVisitAttendee"("userId");

-- ─── Reschedule history (append-only) ────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MeetingScheduleChange" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "meetingId"    TEXT NOT NULL,
  "fromDate"     TEXT NOT NULL,
  "fromTime"     TEXT NOT NULL,
  "fromDuration" INTEGER NOT NULL,
  "toDate"       TEXT NOT NULL,
  "toTime"       TEXT NOT NULL,
  "toDuration"   INTEGER NOT NULL,
  "reason"       TEXT,
  "changedById"  TEXT NOT NULL,
  "changedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MeetingScheduleChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MeetingScheduleChange_real_change_check" CHECK (COALESCE(
    ("fromDate", "fromTime", "fromDuration") IS DISTINCT FROM ("toDate", "toTime", "toDuration")
    AND "toDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "toTime" ~ '^([01]\d|2[0-3]):[0-5]\d$' AND "toDuration" BETWEEN 5 AND 1440, false))
);
CREATE INDEX IF NOT EXISTS "MeetingScheduleChange_meetingId_idx" ON "MeetingScheduleChange"("meetingId");
CREATE INDEX IF NOT EXISTS "MeetingScheduleChange_firmId_idx" ON "MeetingScheduleChange"("firmId");

CREATE TABLE IF NOT EXISTS "SiteVisitScheduleChange" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "siteVisitId"  TEXT NOT NULL,
  "fromDate"     TEXT NOT NULL,
  "fromTime"     TEXT NOT NULL,
  "fromDuration" INTEGER NOT NULL,
  "toDate"       TEXT NOT NULL,
  "toTime"       TEXT NOT NULL,
  "toDuration"   INTEGER NOT NULL,
  "reason"       TEXT,
  "changedById"  TEXT NOT NULL,
  "changedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SiteVisitScheduleChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SiteVisitScheduleChange_real_change_check" CHECK (COALESCE(
    ("fromDate", "fromTime", "fromDuration") IS DISTINCT FROM ("toDate", "toTime", "toDuration")
    AND "toDate" ~ '^\d{4}-\d{2}-\d{2}$' AND "toTime" ~ '^([01]\d|2[0-3]):[0-5]\d$' AND "toDuration" BETWEEN 5 AND 1440, false))
);
CREATE INDEX IF NOT EXISTS "SiteVisitScheduleChange_siteVisitId_idx" ON "SiteVisitScheduleChange"("siteVisitId");
CREATE INDEX IF NOT EXISTS "SiteVisitScheduleChange_firmId_idx" ON "SiteVisitScheduleChange"("firmId");

-- ─── Site report (separate record, optionally linked to a visit) ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "SiteReport" (
  "id"                TEXT NOT NULL,
  "firmId"            TEXT NOT NULL,
  "projectId"         TEXT NOT NULL,
  "siteVisitId"       TEXT,
  "date"              TEXT NOT NULL,
  "reportedById"      TEXT NOT NULL,
  "weather"           TEXT,
  "workCompleted"     TEXT NOT NULL,
  "mistakesOrIssues"  TEXT,
  "materialsReceived" TEXT,
  "workersPresent"    INTEGER,
  "sourceRef"         TEXT,
  "createdAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SiteReport_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SiteReport_format_check" CHECK (COALESCE(
    length(btrim("workCompleted")) >= 1
    AND "date" ~ '^\d{4}-\d{2}-\d{2}$'
    AND ("workersPresent" IS NULL OR "workersPresent" >= 0), false))
);
CREATE INDEX IF NOT EXISTS "SiteReport_firmId_projectId_date_idx" ON "SiteReport"("firmId", "projectId", "date");
CREATE INDEX IF NOT EXISTS "SiteReport_siteVisitId_idx" ON "SiteReport"("siteVisitId");
CREATE UNIQUE INDEX IF NOT EXISTS "SiteReport_firmId_sourceRef_key" ON "SiteReport"("firmId", "sourceRef") WHERE "sourceRef" IS NOT NULL;

-- ─── Foreign keys (idempotent). Composite (x, firmId) keys pin the child to the SAME firm as its parent, so a bug or a
--     bypassed policy can never link a record to another tenant's project / visit / meeting. ───────────────────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Meeting', 'Meeting_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Meeting', 'Meeting_project_firm_fkey', 'FOREIGN KEY ("projectId", "firmId") REFERENCES "Project"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Meeting', 'Meeting_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Meeting', 'Meeting_heldById_fkey', 'FOREIGN KEY ("heldById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Meeting', 'Meeting_cancelledById_fkey', 'FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisit', 'SiteVisit_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteVisit', 'SiteVisit_project_firm_fkey', 'FOREIGN KEY ("projectId", "firmId") REFERENCES "Project"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisit', 'SiteVisit_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisit', 'SiteVisit_heldById_fkey', 'FOREIGN KEY ("heldById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisit', 'SiteVisit_cancelledById_fkey', 'FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingAttendee', 'MeetingAttendee_meetingId_fkey', 'FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingAttendee', 'MeetingAttendee_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisitAttendee', 'SiteVisitAttendee_siteVisitId_fkey', 'FOREIGN KEY ("siteVisitId") REFERENCES "SiteVisit"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteVisitAttendee', 'SiteVisitAttendee_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingScheduleChange', 'MeetingScheduleChange_meeting_firm_fkey', 'FOREIGN KEY ("meetingId", "firmId") REFERENCES "Meeting"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingScheduleChange', 'MeetingScheduleChange_changedById_fkey', 'FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisitScheduleChange', 'SiteVisitScheduleChange_visit_firm_fkey', 'FOREIGN KEY ("siteVisitId", "firmId") REFERENCES "SiteVisit"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteVisitScheduleChange', 'SiteVisitScheduleChange_changedById_fkey', 'FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteReport', 'SiteReport_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteReport', 'SiteReport_project_firm_fkey', 'FOREIGN KEY ("projectId", "firmId") REFERENCES "Project"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteReport', 'SiteReport_visit_firm_fkey', 'FOREIGN KEY ("siteVisitId", "firmId") REFERENCES "SiteVisit"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteReport', 'SiteReport_reportedById_fkey', 'FOREIGN KEY ("reportedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- ─── Guards ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Meeting / SiteVisit rows: identity and ownership never change; a CANCELLED row is final; a HELD row is history (status
-- cannot move back, and only the free-text notes may be amended); a scheduled row may change freely (reschedule, edit).
CREATE OR REPLACE FUNCTION fn_event_guard_update() RETURNS trigger AS $$
DECLARE o jsonb; n jsonb;
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."projectId" IS DISTINCT FROM OLD."projectId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."sourceRef" IS DISTINCT FROM OLD."sourceRef" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_IMMUTABLE_FIELD: identity, project and ownership of % % cannot change', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW010';
  END IF;
  IF OLD."status" = 'cancelled' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_FINALIZED: % % is cancelled and cannot be changed', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW010';
  END IF;
  IF OLD."status" = 'held' THEN
    IF NEW."status" <> 'held' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:EVENT_FINALIZED: % % was held and its status cannot change', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW010';
    END IF;
    o := to_jsonb(OLD) - ARRAY['outcome','observations','expenseNote','updatedAt']::text[];
    n := to_jsonb(NEW) - ARRAY['outcome','observations','expenseNote','updatedAt']::text[];
    IF o IS DISTINCT FROM n THEN
      RAISE EXCEPTION 'ARCHOS_ERR:EVENT_FINALIZED: % % was held; only its notes can be amended', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW010';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- A HELD record is permanent history. Everything else is deletable by the application (Admin-only, enforced in the service);
-- tenant offboarding (platform role with the purge flag) may delete anything.
CREATE OR REPLACE FUNCTION fn_event_guard_delete() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'held' AND NOT fn_work_session_purge_allowed() THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_DELETE_FORBIDDEN: % % was held and is permanent history', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW011';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Attendees may only change while the parent is still scheduled (a held / cancelled event keeps who was invited and who
-- attended); an attendee must belong to the same firm as the event. When the parent row is already gone (cascade delete of a
-- cancelled event) the change is allowed.
CREATE OR REPLACE FUNCTION fn_meeting_attendee_guard() RETURNS trigger AS $$
DECLARE st text; pf text; uf text; mid text;
BEGIN
  mid := COALESCE(NEW."meetingId", OLD."meetingId");
  SELECT "status", "firmId" INTO st, pf FROM "Meeting" WHERE "id" = mid;
  IF NOT FOUND THEN RETURN COALESCE(NEW, OLD); END IF;
  IF st <> 'scheduled' AND NOT fn_work_session_purge_allowed() THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_CHILD_LOCKED: attendees of a % meeting cannot change', st USING ERRCODE = 'AW012';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "firmId" INTO uf FROM "User" WHERE "id" = NEW."userId";
    IF uf IS DISTINCT FROM pf THEN
      RAISE EXCEPTION 'ARCHOS_ERR:EVENT_ATTENDEE_FIRM: an attendee must belong to the same firm as the meeting' USING ERRCODE = 'AW012';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

CREATE OR REPLACE FUNCTION fn_site_visit_attendee_guard() RETURNS trigger AS $$
DECLARE st text; pf text; uf text; vid text;
BEGIN
  vid := COALESCE(NEW."siteVisitId", OLD."siteVisitId");
  SELECT "status", "firmId" INTO st, pf FROM "SiteVisit" WHERE "id" = vid;
  IF NOT FOUND THEN RETURN COALESCE(NEW, OLD); END IF;
  IF st <> 'scheduled' AND NOT fn_work_session_purge_allowed() THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_CHILD_LOCKED: attendees of a % site visit cannot change', st USING ERRCODE = 'AW012';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "firmId" INTO uf FROM "User" WHERE "id" = NEW."userId";
    IF uf IS DISTINCT FROM pf THEN
      RAISE EXCEPTION 'ARCHOS_ERR:EVENT_ATTENDEE_FIRM: an attendee must belong to the same firm as the site visit' USING ERRCODE = 'AW012';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Reschedule history is append-only; it disappears only with its (cancelled / mistaken) parent or a tenant purge.
-- TG_ARGV[0] = parent table, TG_ARGV[1] = the parent id column of this table.
CREATE OR REPLACE FUNCTION fn_event_history_guard() RETURNS trigger AS $$
DECLARE parent_id text; has_parent boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_HISTORY_APPEND_ONLY: % rows are immutable history', TG_TABLE_NAME USING ERRCODE = 'AW013';
  END IF;
  IF fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
  parent_id := to_jsonb(OLD) ->> TG_ARGV[1];
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE "id" = $1)', TG_ARGV[0]) INTO has_parent USING parent_id;
  IF has_parent THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_HISTORY_APPEND_ONLY: % rows cannot be deleted while the record exists', TG_TABLE_NAME USING ERRCODE = 'AW013';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- A report linked to a visit must be on the visit's project.
CREATE OR REPLACE FUNCTION fn_site_report_guard() RETURNS trigger AS $$
DECLARE vp text;
BEGIN
  IF NEW."siteVisitId" IS NOT NULL THEN
    SELECT "projectId" INTO vp FROM "SiteVisit" WHERE "id" = NEW."siteVisitId";
    IF vp IS DISTINCT FROM NEW."projectId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:SITE_REPORT_VISIT_PROJECT: a report can only be linked to a visit of the same project' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS trg_meeting_guard_update ON "Meeting";
CREATE TRIGGER trg_meeting_guard_update BEFORE UPDATE ON "Meeting" FOR EACH ROW EXECUTE FUNCTION fn_event_guard_update();
DROP TRIGGER IF EXISTS trg_meeting_guard_delete ON "Meeting";
CREATE TRIGGER trg_meeting_guard_delete BEFORE DELETE ON "Meeting" FOR EACH ROW EXECUTE FUNCTION fn_event_guard_delete();
DROP TRIGGER IF EXISTS trg_meeting_forbid_truncate ON "Meeting";
CREATE TRIGGER trg_meeting_forbid_truncate BEFORE TRUNCATE ON "Meeting" FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_history_truncate();

DROP TRIGGER IF EXISTS trg_site_visit_guard_update ON "SiteVisit";
CREATE TRIGGER trg_site_visit_guard_update BEFORE UPDATE ON "SiteVisit" FOR EACH ROW EXECUTE FUNCTION fn_event_guard_update();
DROP TRIGGER IF EXISTS trg_site_visit_guard_delete ON "SiteVisit";
CREATE TRIGGER trg_site_visit_guard_delete BEFORE DELETE ON "SiteVisit" FOR EACH ROW EXECUTE FUNCTION fn_event_guard_delete();
DROP TRIGGER IF EXISTS trg_site_visit_forbid_truncate ON "SiteVisit";
CREATE TRIGGER trg_site_visit_forbid_truncate BEFORE TRUNCATE ON "SiteVisit" FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_history_truncate();

DROP TRIGGER IF EXISTS trg_meeting_attendee_guard ON "MeetingAttendee";
CREATE TRIGGER trg_meeting_attendee_guard BEFORE INSERT OR UPDATE OR DELETE ON "MeetingAttendee" FOR EACH ROW EXECUTE FUNCTION fn_meeting_attendee_guard();
DROP TRIGGER IF EXISTS trg_site_visit_attendee_guard ON "SiteVisitAttendee";
CREATE TRIGGER trg_site_visit_attendee_guard BEFORE INSERT OR UPDATE OR DELETE ON "SiteVisitAttendee" FOR EACH ROW EXECUTE FUNCTION fn_site_visit_attendee_guard();

DROP TRIGGER IF EXISTS trg_meeting_change_guard ON "MeetingScheduleChange";
CREATE TRIGGER trg_meeting_change_guard BEFORE UPDATE OR DELETE ON "MeetingScheduleChange" FOR EACH ROW EXECUTE FUNCTION fn_event_history_guard('Meeting', 'meetingId');
DROP TRIGGER IF EXISTS trg_site_visit_change_guard ON "SiteVisitScheduleChange";
CREATE TRIGGER trg_site_visit_change_guard BEFORE UPDATE OR DELETE ON "SiteVisitScheduleChange" FOR EACH ROW EXECUTE FUNCTION fn_event_history_guard('SiteVisit', 'siteVisitId');

DROP TRIGGER IF EXISTS trg_site_report_guard ON "SiteReport";
CREATE TRIGGER trg_site_report_guard BEFORE INSERT OR UPDATE ON "SiteReport" FOR EACH ROW EXECUTE FUNCTION fn_site_report_guard();

-- ─── Row-level security ──────────────────────────────────────────────────────────────────────────────────────────────
-- firm_isolation on every table that carries firmId; parent_isolation on the two attendee tables (no firmId of their own).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Meeting','SiteVisit','MeetingScheduleChange','SiteVisitScheduleChange','SiteReport'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
END $$;

ALTER TABLE "MeetingAttendee" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parent_isolation" ON "MeetingAttendee";
CREATE POLICY "parent_isolation" ON "MeetingAttendee" FOR ALL
  USING (EXISTS (SELECT 1 FROM "Meeting" WHERE "id" = "meetingId" AND "firmId" = current_setting('app.current_firm_id', true)))
  WITH CHECK (EXISTS (SELECT 1 FROM "Meeting" WHERE "id" = "meetingId" AND "firmId" = current_setting('app.current_firm_id', true)));

ALTER TABLE "SiteVisitAttendee" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parent_isolation" ON "SiteVisitAttendee";
CREATE POLICY "parent_isolation" ON "SiteVisitAttendee" FOR ALL
  USING (EXISTS (SELECT 1 FROM "SiteVisit" WHERE "id" = "siteVisitId" AND "firmId" = current_setting('app.current_firm_id', true)))
  WITH CHECK (EXISTS (SELECT 1 FROM "SiteVisit" WHERE "id" = "siteVisitId" AND "firmId" = current_setting('app.current_firm_id', true)));

-- ─── Least-privilege grants (roles absent from this cluster are skipped; the table OWNER is not touched) ───────────────
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['Meeting','SiteVisit','MeetingAttendee','SiteVisitAttendee','SiteReport'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO %I', t, r);
      END LOOP;
      -- append-only history: no UPDATE / DELETE for the runtime roles (cascade deletes run as the table owner)
      FOREACH t IN ARRAY ARRAY['MeetingScheduleChange','SiteVisitScheduleChange'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT ON TABLE %I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
  -- Platform roles keep DELETE / TRUNCATE for tenant offboarding (guarded by fn_work_session_purge_allowed()).
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['MeetingScheduleChange','SiteVisitScheduleChange'] LOOP
        EXECUTE format('GRANT DELETE, TRUNCATE ON TABLE %I TO %I', t, r);
      END LOOP;
      FOREACH t IN ARRAY ARRAY['Meeting','SiteVisit'] LOOP
        EXECUTE format('GRANT TRUNCATE ON TABLE %I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
