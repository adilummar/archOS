-- Meetings redesign, step 1 (owner-approved 2026-12-10, docs/MEETINGS_PLAN.md).
--
--  1. Meeting: "code" (MT-YYYY-NNN per firm and creation year), "meetingTypeId", "organiserId", "consultants" (names typed
--     by hand; there is no consultant list). Existing meetings get codes in creation order and their creator as organiser.
--     The held-row guard (fn_event_guard_update) is unchanged: these columns are frozen once a meeting is held.
--  2. MeetingType: the firm's own list of meeting types. Every person in the firm sees and may add to it; other firms never
--     see it (RLS firm_isolation). "nameKey" blocks near-duplicates, computed by fn_site_visit_type_key (migration
--     20261210_site_visit_details), the same rule the site visit types use. Separate from the site visit type list.
--
-- Idempotent (IF NOT EXISTS / pg_constraint checks). RLS firm_isolation + least-privilege grants on the new table.
-- Rollback: ALTER TABLE "Meeting" DROP COLUMN "code", "meetingTypeId", "organiserId", "consultants"; DROP TABLE "MeetingType".

-- ─── 1. Meeting columns ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "code"          TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "meetingTypeId" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "organiserId"   TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "consultants"   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Meeting_code_format_check') THEN
    ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_code_format_check" CHECK ("code" IS NULL OR "code" ~ '^MT-\d{4}-\d{3,}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Meeting_consultants_check') THEN
    ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_consultants_check" CHECK (COALESCE(cardinality("consultants") <= 10, false));
  END IF;
END $$;

-- Backfill codes and organisers (held / cancelled rows are guarded against updates, so the guard is paused for this one
-- statement; the migration runs as the table owner).
ALTER TABLE "Meeting" DISABLE TRIGGER trg_meeting_guard_update;
WITH numbered AS (
  SELECT "id",
         'MT-' || to_char("createdAt", 'YYYY') || '-' ||
         lpad(row_number() OVER (PARTITION BY "firmId", to_char("createdAt", 'YYYY') ORDER BY "createdAt", "id")::text, 3, '0') AS c
  FROM "Meeting" WHERE "code" IS NULL
)
UPDATE "Meeting" m SET "code" = n.c FROM numbered n WHERE m."id" = n."id";
UPDATE "Meeting" SET "organiserId" = "createdById" WHERE "organiserId" IS NULL;
ALTER TABLE "Meeting" ENABLE TRIGGER trg_meeting_guard_update;

CREATE UNIQUE INDEX IF NOT EXISTS "Meeting_firmId_code_key" ON "Meeting"("firmId", "code");
CREATE INDEX IF NOT EXISTS "Meeting_organiserId_idx" ON "Meeting"("organiserId");

-- ─── 2. Meeting types ───────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "MeetingType" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "nameKey"     TEXT NOT NULL,
  "createdById" TEXT,
  "archivedAt"  TIMESTAMP(3),
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MeetingType_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MeetingType_format_check" CHECK (COALESCE(length(btrim("name")) BETWEEN 1 AND 80 AND length("nameKey") >= 1, false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingType_firmId_nameKey_key" ON "MeetingType"("firmId", "nameKey");
CREATE UNIQUE INDEX IF NOT EXISTS "MeetingType_id_firmId_key" ON "MeetingType"("id", "firmId");

-- Every existing firm starts with the same seven types (the application adds them on first use for newer firms).
INSERT INTO "MeetingType" ("id", "firmId", "name", "nameKey", "createdAt", "updatedAt")
SELECT md5(f."id" || ':meeting:' || d.name)::uuid::text, f."id", d.name, fn_site_visit_type_key(d.name), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Firm" f
CROSS JOIN (VALUES ('Client discussion'), ('Design review'), ('Client presentation'), ('Internal review'),
                   ('Site briefing'), ('Consultant coordination'), ('Project kick-off')) AS d(name)
ON CONFLICT DO NOTHING;

-- ─── Foreign keys (the type is firm-pinned with a composite key) ────────────────────────────────────────────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Meeting', 'Meeting_meetingType_firm_fkey', 'FOREIGN KEY ("meetingTypeId", "firmId") REFERENCES "MeetingType"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Meeting', 'Meeting_organiserId_fkey', 'FOREIGN KEY ("organiserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('MeetingType', 'MeetingType_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('MeetingType', 'MeetingType_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- ─── Guard: the organiser must be a user of the meeting's firm ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_meeting_organiser_guard() RETURNS trigger AS $$
DECLARE uf text;
BEGIN
  IF NEW."organiserId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."organiserId" IS DISTINCT FROM OLD."organiserId") THEN
    SELECT "firmId" INTO uf FROM "User" WHERE "id" = NEW."organiserId";
    IF uf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:MEETING_ORGANISER_FIRM: the organiser must belong to the same firm as the meeting' USING ERRCODE = 'AW012';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_meeting_organiser_guard ON "Meeting";
CREATE TRIGGER trg_meeting_organiser_guard BEFORE INSERT OR UPDATE OF "organiserId" ON "Meeting" FOR EACH ROW EXECUTE FUNCTION fn_meeting_organiser_guard();

-- ─── Row-level security ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "MeetingType" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "MeetingType";
CREATE POLICY "firm_isolation" ON "MeetingType" FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- ─── Least-privilege grants (roles absent from this cluster are skipped) ─────────────────────────────────────────────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "MeetingType" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "MeetingType" TO %I', r);
    END IF;
  END LOOP;
END $$;
