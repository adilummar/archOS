-- Meetings redesign step 5 (docs/MEETINGS_PLAN.md): the next meeting date on a meeting creates the follow-up meeting,
-- the same way a site report's next visit date creates the follow-up visit.
--  1. Meeting.nextMeetingDate (YYYY-MM-DD) and Meeting.nextMeetingId (the follow-up it created; unique, same firm and project,
--     never itself; SET NULL when the follow-up is deleted).
--  2. The held-row guard (fn_event_guard_update, shared with SiteVisit) also lets these two columns change on a held meeting,
--     because the next meeting is usually agreed in the meeting itself. Everything else about held rows is unchanged.
-- No new table (RLS unchanged: the columns live on Meeting, which already has firm_isolation). Idempotent.

ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "nextMeetingDate" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "nextMeetingId" TEXT;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Meeting_next_meeting_check', 'CHECK (COALESCE(
        ("nextMeetingDate" IS NULL OR "nextMeetingDate" ~ ''^\d{4}-\d{2}-\d{2}$'')
        AND ("nextMeetingId" IS NULL OR "nextMeetingId" <> "id"), false))'),
    ('Meeting_nextMeetingId_fkey', 'FOREIGN KEY ("nextMeetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE')
  ) AS v(cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE "Meeting" ADD CONSTRAINT %I %s', c.cname, c.def);
    END IF;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "Meeting_nextMeetingId_key" ON "Meeting"("nextMeetingId");

-- The follow-up must belong to the same firm and project.
CREATE OR REPLACE FUNCTION fn_meeting_next_guard() RETURNS trigger AS $$
DECLARE np text; nf text;
BEGIN
  IF NEW."nextMeetingId" IS NOT NULL AND NEW."nextMeetingId" IS DISTINCT FROM OLD."nextMeetingId" THEN
    SELECT "projectId", "firmId" INTO np, nf FROM "Meeting" WHERE "id" = NEW."nextMeetingId";
    IF np IS DISTINCT FROM NEW."projectId" OR nf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:MEETING_NEXT_PROJECT: the follow-up meeting must belong to the same project' USING ERRCODE = 'AW010';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS trg_meeting_next_guard ON "Meeting";
CREATE TRIGGER trg_meeting_next_guard BEFORE UPDATE OF "nextMeetingId" ON "Meeting" FOR EACH ROW EXECUTE FUNCTION fn_meeting_next_guard();

-- Same as 20261214 plus nextMeetingDate / nextMeetingId in the free list, and unlinking on a cancelled meeting.
CREATE OR REPLACE FUNCTION fn_event_guard_update() RETURNS trigger AS $$
DECLARE o jsonb; n jsonb;
  free text[] := ARRAY['outcome','observations','expenseNote','updatedAt',
                       'minutesNotes','minutesStatus','minutesFinalisedAt','minutesFinalisedById','actualStartAt','actualEndAt',
                       'nextMeetingDate','nextMeetingId'];
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."projectId" IS DISTINCT FROM OLD."projectId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."sourceRef" IS DISTINCT FROM OLD."sourceRef" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:EVENT_IMMUTABLE_FIELD: identity, project and ownership of % % cannot change', TG_TABLE_NAME, OLD."id" USING ERRCODE = 'AW010';
  END IF;
  IF OLD."status" = 'cancelled' THEN
    -- Only unlinking the follow-up is allowed (deleting a follow-up sets nextMeetingId to NULL on its source meeting).
    -- (read through jsonb: SiteVisit shares this function and has no nextMeetingId column)
    IF to_jsonb(OLD)->>'nextMeetingId' IS NOT NULL AND to_jsonb(NEW)->>'nextMeetingId' IS NULL
       AND (to_jsonb(OLD) - ARRAY['nextMeetingId','updatedAt']) = (to_jsonb(NEW) - ARRAY['nextMeetingId','updatedAt']) THEN
      RETURN NEW;
    END IF;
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
