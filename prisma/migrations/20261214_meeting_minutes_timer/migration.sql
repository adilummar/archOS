-- Meetings redesign step 4 (docs/MEETINGS_PLAN.md): minutes, the meeting timer and the minutes history.
--  1. Meeting gets minutesNotes (discussion; the existing "outcome" column is the Decisions part of the minutes), minutesStatus
--     draft | final with who / when finalised, and actualStartAt / actualEndAt (the server-saved timer).
--  2. MeetingMinutesRevision: the previous text every time FINAL minutes are amended. The database refuses an amendment to
--     final minutes unless the same transaction wrote a revision row (txId), and refuses to turn final minutes back into a draft.
--  3. The held-row guard (fn_event_guard_update, shared with SiteVisit) now also lets these new columns change on a held meeting.
-- Idempotent; RLS firm_isolation and least-privilege grants for the new table.

-- ─── 1. Meeting columns ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "minutesNotes" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "minutesStatus" TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "minutesFinalisedAt" TIMESTAMP(3);
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "minutesFinalisedById" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "actualStartAt" TIMESTAMP(3);
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "actualEndAt" TIMESTAMP(3);

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Meeting_minutes_check', 'CHECK (COALESCE(
        ("minutesNotes" IS NULL OR length("minutesNotes") <= 20000)
        AND (("minutesStatus" = ''draft'' AND "minutesFinalisedAt" IS NULL AND "minutesFinalisedById" IS NULL)
          OR ("minutesStatus" = ''final'' AND "minutesFinalisedAt" IS NOT NULL AND "minutesFinalisedById" IS NOT NULL AND "status" = ''held'')), false))'),
    ('Meeting_actual_time_check', 'CHECK (COALESCE(
        ("actualEndAt" IS NULL OR ("actualStartAt" IS NOT NULL AND "actualEndAt" > "actualStartAt"
          AND "actualEndAt" - "actualStartAt" <= interval ''24 hours'')), false))'),
    ('Meeting_minutesFinalisedById_fkey', 'FOREIGN KEY ("minutesFinalisedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE "Meeting" ADD CONSTRAINT %I %s', c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- ─── 2. Minutes history ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MeetingMinutesRevision" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "meetingId"   TEXT NOT NULL,
  "notes"       TEXT,
  "outcome"     TEXT,
  "reason"      TEXT,
  "editedById"  TEXT NOT NULL,
  "editedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "txId"        BIGINT NOT NULL DEFAULT txid_current(),
  CONSTRAINT "MeetingMinutesRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MeetingMinutesRevision_reason_check" CHECK ("reason" IS NULL OR length(btrim("reason")) BETWEEN 1 AND 500)
);
CREATE INDEX IF NOT EXISTS "MeetingMinutesRevision_meetingId_editedAt_idx" ON "MeetingMinutesRevision"("meetingId", "editedAt");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('MeetingMinutesRevision_meeting_firm_fkey', 'FOREIGN KEY ("meetingId", "firmId") REFERENCES "Meeting"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingMinutesRevision_editedById_fkey', 'FOREIGN KEY ("editedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE "MeetingMinutesRevision" ADD CONSTRAINT %I %s', c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- A revision is history: it never changes.
CREATE OR REPLACE FUNCTION fn_meeting_minutes_revision_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:MINUTES_HISTORY_FIXED: minutes history cannot be changed' USING ERRCODE = 'AW010';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_meeting_minutes_revision_guard ON "MeetingMinutesRevision";
CREATE TRIGGER trg_meeting_minutes_revision_guard BEFORE UPDATE ON "MeetingMinutesRevision" FOR EACH ROW EXECUTE FUNCTION fn_meeting_minutes_revision_guard();

-- Final minutes stay final; changing their text needs a revision row written in the same transaction.
CREATE OR REPLACE FUNCTION fn_meeting_minutes_guard() RETURNS trigger AS $$
BEGIN
  IF OLD."minutesStatus" = 'final' THEN
    IF NEW."minutesStatus" <> 'final' OR NEW."minutesFinalisedAt" IS DISTINCT FROM OLD."minutesFinalisedAt"
       OR NEW."minutesFinalisedById" IS DISTINCT FROM OLD."minutesFinalisedById" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:MINUTES_FINAL: final minutes cannot go back to draft' USING ERRCODE = 'AW010';
    END IF;
    IF (NEW."minutesNotes" IS DISTINCT FROM OLD."minutesNotes" OR NEW."outcome" IS DISTINCT FROM OLD."outcome")
       AND NOT EXISTS (SELECT 1 FROM "MeetingMinutesRevision" WHERE "meetingId" = NEW."id" AND "txId" = txid_current()) THEN
      RAISE EXCEPTION 'ARCHOS_ERR:MINUTES_FINAL: final minutes can only be amended with a history entry' USING ERRCODE = 'AW010';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_meeting_minutes_guard ON "Meeting";
CREATE TRIGGER trg_meeting_minutes_guard BEFORE UPDATE ON "Meeting" FOR EACH ROW EXECUTE FUNCTION fn_meeting_minutes_guard();

-- ─── 3. Held-row guard: same rules as 20261126, plus the minutes and timer columns may change on a held meeting ───────
CREATE OR REPLACE FUNCTION fn_event_guard_update() RETURNS trigger AS $$
DECLARE o jsonb; n jsonb;
  free text[] := ARRAY['outcome','observations','expenseNote','updatedAt',
                       'minutesNotes','minutesStatus','minutesFinalisedAt','minutesFinalisedById','actualStartAt','actualEndAt'];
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
    o := to_jsonb(OLD) - free;
    n := to_jsonb(NEW) - free;
    IF o IS DISTINCT FROM n THEN
      RAISE EXCEPTION 'ARCHOS_ERR:EVENT_FINALIZED: % % was held; only its notes can be amended', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW010';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- ─── Row-level security and grants for the new table ────────────────────────────────────────────────────────────────
ALTER TABLE "MeetingMinutesRevision" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "MeetingMinutesRevision";
CREATE POLICY "firm_isolation" ON "MeetingMinutesRevision" FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "MeetingMinutesRevision" FROM %I', r);
      -- history is append-only for the app: no UPDATE (the trigger refuses it anyway); DELETE only via the meeting cascade
      EXECUTE format('GRANT SELECT, INSERT, DELETE ON TABLE "MeetingMinutesRevision" TO %I', r);
    END IF;
  END LOOP;
END $$;
