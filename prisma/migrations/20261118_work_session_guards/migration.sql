-- Work-session integrity: one open session per user, Option A adjustment ledger, declaration history,
-- immutability guards, least-privilege grants.
--
-- TRUST BOUNDARY (read this): row triggers, CHECKs, RLS and grants bind the runtime roles (archos_app_role / archos_runtime /
-- archos_platform) and also the table owner for UPDATE/DELETE/TRUNCATE (triggers fire for owners). They do NOT stop a
-- role that can run DDL (table owner or superuser can DROP/DISABLE a trigger, ALTER a table or DROP the table). That role
-- is the migration/DBA identity and must not be used by the running application for tenant traffic.
--
-- Deletion policy: work-session history is permanent while the task/firm exists. Task and Client Revision foreign keys are
-- RESTRICT (a task/revision with sessions cannot be hard-deleted; archive/cancel instead). The ONLY purge path is tenant
-- offboarding by the platform role inside a transaction that sets archos.tenant_purge = 'on'.
--
-- Error contract: guards raise SQLSTATE AW001..AW006 with a message starting ARCHOS_ERR:<CODE>; the application maps them
-- (translateWorkSessionDbError) to safe 409/422 responses.

-- ─── 0. Preflight: refuse to build the per-user unique index over duplicate open sessions ────────────────────────────
DO $$
DECLARE dup integer;
BEGIN
  SELECT count(*) INTO dup FROM (
    SELECT 1 FROM "TaskWorkSession" WHERE "endedAt" IS NULL GROUP BY "firmId", "userId" HAVING count(*) > 1
  ) d;
  IF dup > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT FAILED: % user(s) have more than one open TaskWorkSession. Resolve them (Admin review) before applying this migration.', dup;
  END IF;
END $$;

-- ─── 1. TaskWorkSession additions ────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "TaskWorkSession" ADD COLUMN IF NOT EXISTS "isAdjusted" BOOLEAN NOT NULL DEFAULT false;

-- At most ONE open session per user per firm (final concurrency guard for the one-active-session rule).
CREATE UNIQUE INDEX IF NOT EXISTS "TaskWorkSession_one_open_per_user_firm"
  ON "TaskWorkSession"("firmId", "userId") WHERE "endedAt" IS NULL;

-- endedAt and durationSeconds are set together. NOT VALID: enforced for every new/updated row without scanning legacy rows
-- (validate separately after auditing: SELECT count(*) FROM "TaskWorkSession" WHERE ("endedAt" IS NULL) <> ("durationSeconds" IS NULL)).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSession_ended_duration_consistent') THEN
    ALTER TABLE "TaskWorkSession"
      ADD CONSTRAINT "TaskWorkSession_ended_duration_consistent"
      CHECK (("endedAt" IS NULL) = ("durationSeconds" IS NULL)) NOT VALID;
  END IF;
END $$;

-- History is never cascaded away: RESTRICT instead of CASCADE.
ALTER TABLE "TaskWorkSession" DROP CONSTRAINT IF EXISTS "TaskWorkSession_taskId_fkey";
ALTER TABLE "TaskWorkSession"
  ADD CONSTRAINT "TaskWorkSession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TaskWorkSession" DROP CONSTRAINT IF EXISTS "TaskWorkSession_clientRevisionId_fkey";
ALTER TABLE "TaskWorkSession"
  ADD CONSTRAINT "TaskWorkSession_clientRevisionId_fkey" FOREIGN KEY ("clientRevisionId") REFERENCES "TaskClientRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── 2. Declaration history (No-Attendance workflow) ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "TaskWorkSessionDeclaration" (
  "id"              TEXT NOT NULL,
  "firmId"          TEXT NOT NULL,
  "sessionId"       TEXT NOT NULL,
  "userId"          TEXT NOT NULL,
  "declaredEndedAt" TIMESTAMP(3) NOT NULL,
  "reason"          TEXT NOT NULL,
  "status"          TEXT NOT NULL DEFAULT 'pending',
  "supersedesId"    TEXT,
  "reviewedById"    TEXT,
  "reviewedAt"      TIMESTAMP(3),
  "reviewReason"    TEXT,
  "isSelfReview"    BOOLEAN NOT NULL DEFAULT false,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TaskWorkSessionDeclaration_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TaskWorkSessionDeclaration_status_check"
    CHECK ("status" IN ('pending','approved','rejected','withdrawn','superseded')),
  -- A decision always names who decided and when; a pending row has neither.
  CONSTRAINT "TaskWorkSessionDeclaration_decision_check"
    CHECK (("status" = 'pending' AND "reviewedById" IS NULL AND "reviewedAt" IS NULL)
        OR ("status" <> 'pending' AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL)),
  CONSTRAINT "TaskWorkSessionDeclaration_reason_check"
    CHECK (length(regexp_replace("reason", '\s', '', 'g')) >= 10),
  -- rejection / withdrawal / supersession must carry the reviewer's feedback
  CONSTRAINT "TaskWorkSessionDeclaration_feedback_check"
    CHECK ("status" NOT IN ('rejected','superseded') OR length(regexp_replace(coalesce("reviewReason",''), '\s', '', 'g')) >= 10)
);
ALTER TABLE "TaskWorkSessionDeclaration" ADD COLUMN IF NOT EXISTS "supersedesId" TEXT;

CREATE TABLE IF NOT EXISTS "TaskWorkSessionAdjustment" (
  "id"                       TEXT NOT NULL,
  "firmId"                   TEXT NOT NULL,
  "sessionId"                TEXT NOT NULL,
  "declarationId"            TEXT,
  "source"                   TEXT NOT NULL,
  "originalUserId"           TEXT NOT NULL,
  "originalTaskId"           TEXT NOT NULL,
  "originalClientRevisionId" TEXT,
  "originalStartedAt"        TIMESTAMP(3) NOT NULL,
  "originalEndedAt"          TIMESTAMP(3),
  "originalDurationSeconds"  INTEGER,
  "originalEndReason"        TEXT,
  "originalFromStatus"       TEXT,
  "originalToStatus"         TEXT,
  "originalStartEvent"       TEXT NOT NULL,
  "originalAttendanceState"  TEXT NOT NULL,
  "actorId"                  TEXT NOT NULL,
  "actorRole"                TEXT NOT NULL,
  "resolvedAt"               TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reason"                   TEXT NOT NULL,
  "isSelfResolution"         BOOLEAN NOT NULL DEFAULT false,
  "acknowledgedOverlap"      BOOLEAN NOT NULL DEFAULT false,
  "adjustedEndedAt"          TIMESTAMP(3) NOT NULL,
  "adjustedDurationSeconds"  INTEGER NOT NULL,
  "evidenceSnapshot"         JSONB NOT NULL,
  "createdAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskWorkSessionAdjustment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TaskWorkSessionAdjustment_source_check" CHECK ("source" IN ('admin_resolution','declaration_approval')),
  CONSTRAINT "TaskWorkSessionAdjustment_declaration_source_check"
    CHECK (("source" = 'declaration_approval') = ("declarationId" IS NOT NULL)),
  -- Option A closes a session that was OPEN: its original end and duration are explicitly NULL.
  CONSTRAINT "TaskWorkSessionAdjustment_original_open_check"
    CHECK ("originalEndedAt" IS NULL AND "originalDurationSeconds" IS NULL),
  CONSTRAINT "TaskWorkSessionAdjustment_range_check"
    CHECK ("adjustedEndedAt" >= "originalStartedAt" AND "adjustedEndedAt" <= "resolvedAt" AND "adjustedDurationSeconds" >= 0),
  CONSTRAINT "TaskWorkSessionAdjustment_reason_check"
    CHECK (length(regexp_replace("reason", '\s', '', 'g')) >= 10),
  CONSTRAINT "TaskWorkSessionAdjustment_actor_check" CHECK ("actorRole" IN ('admin','team_lead')),
  CONSTRAINT "TaskWorkSessionAdjustment_evidence_check" CHECK (jsonb_typeof("evidenceSnapshot") = 'object')
);

-- ─── 3. Keys and indexes ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS "TaskWorkSessionAdjustment_sessionId_key" ON "TaskWorkSessionAdjustment"("sessionId");
CREATE UNIQUE INDEX IF NOT EXISTS "TaskWorkSessionAdjustment_declarationId_key" ON "TaskWorkSessionAdjustment"("declarationId");
CREATE INDEX IF NOT EXISTS "TaskWorkSessionAdjustment_firmId_idx" ON "TaskWorkSessionAdjustment"("firmId");
CREATE INDEX IF NOT EXISTS "TaskWorkSessionAdjustment_actorId_idx" ON "TaskWorkSessionAdjustment"("actorId");

CREATE UNIQUE INDEX IF NOT EXISTS "TaskWorkSessionDeclaration_supersedesId_key" ON "TaskWorkSessionDeclaration"("supersedesId");
CREATE INDEX IF NOT EXISTS "TaskWorkSessionDeclaration_firmId_idx" ON "TaskWorkSessionDeclaration"("firmId");
CREATE INDEX IF NOT EXISTS "TaskWorkSessionDeclaration_sessionId_idx" ON "TaskWorkSessionDeclaration"("sessionId");
CREATE INDEX IF NOT EXISTS "TaskWorkSessionDeclaration_userId_idx" ON "TaskWorkSessionDeclaration"("userId");
CREATE INDEX IF NOT EXISTS "TaskWorkSessionDeclaration_status_idx" ON "TaskWorkSessionDeclaration"("status");
-- At most ONE pending declaration per session (database-level duplicate prevention).
CREATE UNIQUE INDEX IF NOT EXISTS "TaskWorkSessionDeclaration_one_pending_per_session"
  ON "TaskWorkSessionDeclaration"("sessionId") WHERE "status" = 'pending';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSessionAdjustment_sessionId_fkey') THEN
    ALTER TABLE "TaskWorkSessionAdjustment" ADD CONSTRAINT "TaskWorkSessionAdjustment_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES "TaskWorkSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSessionAdjustment_declarationId_fkey') THEN
    ALTER TABLE "TaskWorkSessionAdjustment" ADD CONSTRAINT "TaskWorkSessionAdjustment_declarationId_fkey"
      FOREIGN KEY ("declarationId") REFERENCES "TaskWorkSessionDeclaration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSessionAdjustment_actorId_fkey') THEN
    ALTER TABLE "TaskWorkSessionAdjustment" ADD CONSTRAINT "TaskWorkSessionAdjustment_actorId_fkey"
      FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSessionDeclaration_sessionId_fkey') THEN
    ALTER TABLE "TaskWorkSessionDeclaration" ADD CONSTRAINT "TaskWorkSessionDeclaration_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES "TaskWorkSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSessionDeclaration_supersedesId_fkey') THEN
    ALTER TABLE "TaskWorkSessionDeclaration" ADD CONSTRAINT "TaskWorkSessionDeclaration_supersedesId_fkey"
      FOREIGN KEY ("supersedesId") REFERENCES "TaskWorkSessionDeclaration"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSessionDeclaration_reviewedById_fkey') THEN
    ALTER TABLE "TaskWorkSessionDeclaration" ADD CONSTRAINT "TaskWorkSessionDeclaration_reviewedById_fkey"
      FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── 4. Guard functions ──────────────────────────────────────────────────────────────────────────────────────────────

-- Tenant offboarding is the only legitimate purge: platform role + explicit transaction-local flag.
CREATE OR REPLACE FUNCTION fn_work_session_purge_allowed() RETURNS boolean AS $$
BEGIN
  -- Platform roles: archos_platform (local / production naming) and archos_staging_platform (the staging environment's
  -- own platform role). A role that does not exist in this cluster is simply not a candidate (never an error).
  RETURN coalesce(current_setting('archos.tenant_purge', true), '') = 'on'
     AND (
       (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'archos_platform') AND pg_has_role(current_user, 'archos_platform', 'member'))
       OR
       (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'archos_staging_platform') AND pg_has_role(current_user, 'archos_staging_platform', 'member'))
     );
EXCEPTION WHEN undefined_object THEN
  RETURN false;
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public, pg_catalog;

-- TaskWorkSession UPDATE: the ONLY legal update is the single open -> closed transition; identity never changes.
CREATE OR REPLACE FUNCTION fn_guard_work_session_update() RETURNS trigger AS $$
BEGIN
  IF OLD."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SESSION_CLOSED_IMMUTABLE: TaskWorkSession % is closed and cannot be modified', OLD."id" USING ERRCODE = 'AW001';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."taskId" IS DISTINCT FROM OLD."taskId"
     OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt"
     OR NEW."startedById" IS DISTINCT FROM OLD."startedById" OR NEW."startEvent" IS DISTINCT FROM OLD."startEvent"
     OR NEW."fromStatus" IS DISTINCT FROM OLD."fromStatus" OR NEW."clientRevisionId" IS DISTINCT FROM OLD."clientRevisionId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SESSION_IDENTITY_IMMUTABLE: identity columns of TaskWorkSession % cannot change', OLD."id" USING ERRCODE = 'AW002';
  END IF;
  IF NEW."endedAt" IS NULL OR NEW."durationSeconds" IS NULL THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SESSION_INVALID_TRANSITION: an open TaskWorkSession can only be updated by closing it (endedAt and durationSeconds together)' USING ERRCODE = 'AW002';
  END IF;
  IF NEW."endedAt" < NEW."startedAt" OR NEW."durationSeconds" < 0 THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SESSION_INVALID_TRANSITION: endedAt must not precede startedAt and duration must be >= 0' USING ERRCODE = 'AW002';
  END IF;
  IF NEW."isAdjusted" IS DISTINCT FROM coalesce(NEW."endReason" IN ('admin_resolved','declaration_approved'), false) THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SESSION_INVALID_TRANSITION: isAdjusted must be true exactly for admin_resolved / declaration_approved closures' USING ERRCODE = 'AW002';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

CREATE OR REPLACE FUNCTION fn_forbid_history_delete() RETURNS trigger AS $$
BEGIN
  IF fn_work_session_purge_allowed() THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ARCHOS_ERR:HISTORY_DELETE_FORBIDDEN: % rows are permanent audit history and cannot be deleted', TG_TABLE_NAME USING ERRCODE = 'AW004';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

CREATE OR REPLACE FUNCTION fn_forbid_history_truncate() RETURNS trigger AS $$
BEGIN
  IF fn_work_session_purge_allowed() THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'ARCHOS_ERR:HISTORY_DELETE_FORBIDDEN: % cannot be truncated', TG_TABLE_NAME USING ERRCODE = 'AW004';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

CREATE OR REPLACE FUNCTION fn_adjustment_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ARCHOS_ERR:ADJUSTMENT_APPEND_ONLY: TaskWorkSessionAdjustment rows are immutable audit records' USING ERRCODE = 'AW003';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Declarations: a pending row may be decided exactly once (only the decision columns change); decided rows never change.
CREATE OR REPLACE FUNCTION fn_guard_declaration_update() RETURNS trigger AS $$
BEGIN
  IF OLD."status" <> 'pending' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:DECLARATION_FINALIZED: declaration % is finalized and cannot be updated', OLD."id" USING ERRCODE = 'AW003';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."sessionId" IS DISTINCT FROM OLD."sessionId"
     OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."declaredEndedAt" IS DISTINCT FROM OLD."declaredEndedAt"
     OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."supersedesId" IS DISTINCT FROM OLD."supersedesId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:DECLARATION_FINALIZED: the content of declaration % cannot be changed', OLD."id" USING ERRCODE = 'AW003';
  END IF;
  IF NEW."status" = 'pending' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:DECLARATION_FINALIZED: a pending declaration can only be updated by deciding it' USING ERRCODE = 'AW003';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Declarations: a resubmission must link to the previous REJECTED/WITHDRAWN declaration of the same session, and a
-- declaration can only be filed for a session that is still open.
CREATE OR REPLACE FUNCTION fn_guard_declaration_insert() RETURNS trigger AS $$
DECLARE prev record; sess record;
BEGIN
  SELECT "endedAt", "userId" INTO sess FROM "TaskWorkSession" WHERE "id" = NEW."sessionId";
  IF NOT FOUND OR sess."endedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SESSION_ALREADY_CLOSED: declarations can only be filed for an open session' USING ERRCODE = 'AW006';
  END IF;
  IF NEW."status" <> 'pending' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:DECLARATION_CHAIN_INVALID: a declaration is created pending' USING ERRCODE = 'AW006';
  END IF;
  IF NEW."supersedesId" IS NOT NULL THEN
    SELECT "sessionId", "status" INTO prev FROM "TaskWorkSessionDeclaration" WHERE "id" = NEW."supersedesId";
    IF NOT FOUND OR prev."sessionId" <> NEW."sessionId" OR prev."status" NOT IN ('rejected','withdrawn') THEN
      RAISE EXCEPTION 'ARCHOS_ERR:DECLARATION_CHAIN_INVALID: a resubmission must follow a rejected or withdrawn declaration of the same session' USING ERRCODE = 'AW006';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM "TaskWorkSessionDeclaration" WHERE "sessionId" = NEW."sessionId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:DECLARATION_CHAIN_INVALID: earlier declarations exist for this session; link the new one with supersedesId' USING ERRCODE = 'AW006';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- Deferred consistency checks (evaluated at COMMIT): an adjustment and its closure exist together, in both directions.
CREATE OR REPLACE FUNCTION fn_check_adjustment_consistency() RETURNS trigger AS $$
DECLARE s record; d record;
BEGIN
  SELECT * INTO s FROM "TaskWorkSession" WHERE "id" = NEW."sessionId";
  IF NOT FOUND
     OR s."endedAt" IS DISTINCT FROM NEW."adjustedEndedAt"
     OR s."durationSeconds" IS DISTINCT FROM NEW."adjustedDurationSeconds"
     OR s."isAdjusted" IS NOT TRUE
     OR s."endedById" IS DISTINCT FROM NEW."actorId"
     OR s."endReason" IS DISTINCT FROM (CASE NEW."source" WHEN 'admin_resolution' THEN 'admin_resolved' ELSE 'declaration_approved' END)
     OR s."startedAt" IS DISTINCT FROM NEW."originalStartedAt"
     OR s."userId" IS DISTINCT FROM NEW."originalUserId"
     OR s."taskId" IS DISTINCT FROM NEW."originalTaskId"
     OR s."clientRevisionId" IS DISTINCT FROM NEW."originalClientRevisionId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:ADJUSTMENT_INCONSISTENT: adjustment % does not match the closed session', NEW."id" USING ERRCODE = 'AW005';
  END IF;
  IF NEW."declarationId" IS NOT NULL THEN
    SELECT "status", "sessionId" INTO d FROM "TaskWorkSessionDeclaration" WHERE "id" = NEW."declarationId";
    IF NOT FOUND OR d."status" <> 'approved' OR d."sessionId" <> NEW."sessionId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:ADJUSTMENT_INCONSISTENT: the declaration of adjustment % is not an approved declaration of the same session', NEW."id" USING ERRCODE = 'AW005';
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

CREATE OR REPLACE FUNCTION fn_check_session_has_adjustment() RETURNS trigger AS $$
BEGIN
  IF NEW."isAdjusted" AND NOT EXISTS (SELECT 1 FROM "TaskWorkSessionAdjustment" WHERE "sessionId" = NEW."id") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:ADJUSTMENT_INCONSISTENT: session % is marked adjusted but has no adjustment record', NEW."id" USING ERRCODE = 'AW005';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

CREATE OR REPLACE FUNCTION fn_check_declaration_approval() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'approved' AND NOT EXISTS (SELECT 1 FROM "TaskWorkSessionAdjustment" WHERE "declarationId" = NEW."id") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:ADJUSTMENT_INCONSISTENT: approved declaration % has no adjustment record', NEW."id" USING ERRCODE = 'AW005';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- ─── 5. Triggers ─────────────────────────────────────────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_protect_closed_work_session ON "TaskWorkSession";
DROP TRIGGER IF EXISTS trg_prevent_delete_work_session ON "TaskWorkSession";
DROP TRIGGER IF EXISTS trg_guard_work_session_update ON "TaskWorkSession";
CREATE TRIGGER trg_guard_work_session_update BEFORE UPDATE ON "TaskWorkSession"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_work_session_update();
DROP TRIGGER IF EXISTS trg_forbid_work_session_delete ON "TaskWorkSession";
CREATE TRIGGER trg_forbid_work_session_delete BEFORE DELETE ON "TaskWorkSession"
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_history_delete();
DROP TRIGGER IF EXISTS trg_forbid_work_session_truncate ON "TaskWorkSession";
CREATE TRIGGER trg_forbid_work_session_truncate BEFORE TRUNCATE ON "TaskWorkSession"
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_history_truncate();
DROP TRIGGER IF EXISTS trg_session_has_adjustment ON "TaskWorkSession";
CREATE CONSTRAINT TRIGGER trg_session_has_adjustment AFTER UPDATE ON "TaskWorkSession"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_session_has_adjustment();

DROP TRIGGER IF EXISTS trg_adjustment_append_only ON "TaskWorkSessionAdjustment";
CREATE TRIGGER trg_adjustment_append_only BEFORE UPDATE ON "TaskWorkSessionAdjustment"
  FOR EACH ROW EXECUTE FUNCTION fn_adjustment_append_only();
DROP TRIGGER IF EXISTS trg_forbid_adjustment_delete ON "TaskWorkSessionAdjustment";
CREATE TRIGGER trg_forbid_adjustment_delete BEFORE DELETE ON "TaskWorkSessionAdjustment"
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_history_delete();
DROP TRIGGER IF EXISTS trg_forbid_adjustment_truncate ON "TaskWorkSessionAdjustment";
CREATE TRIGGER trg_forbid_adjustment_truncate BEFORE TRUNCATE ON "TaskWorkSessionAdjustment"
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_history_truncate();
DROP TRIGGER IF EXISTS trg_adjustment_consistency ON "TaskWorkSessionAdjustment";
CREATE CONSTRAINT TRIGGER trg_adjustment_consistency AFTER INSERT ON "TaskWorkSessionAdjustment"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_adjustment_consistency();

DROP TRIGGER IF EXISTS trg_guard_declaration_update ON "TaskWorkSessionDeclaration";
CREATE TRIGGER trg_guard_declaration_update BEFORE UPDATE ON "TaskWorkSessionDeclaration"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_declaration_update();
DROP TRIGGER IF EXISTS trg_guard_declaration_insert ON "TaskWorkSessionDeclaration";
CREATE TRIGGER trg_guard_declaration_insert BEFORE INSERT ON "TaskWorkSessionDeclaration"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_declaration_insert();
DROP TRIGGER IF EXISTS trg_forbid_declaration_delete ON "TaskWorkSessionDeclaration";
CREATE TRIGGER trg_forbid_declaration_delete BEFORE DELETE ON "TaskWorkSessionDeclaration"
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_history_delete();
DROP TRIGGER IF EXISTS trg_forbid_declaration_truncate ON "TaskWorkSessionDeclaration";
CREATE TRIGGER trg_forbid_declaration_truncate BEFORE TRUNCATE ON "TaskWorkSessionDeclaration"
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_history_truncate();
DROP TRIGGER IF EXISTS trg_declaration_approval ON "TaskWorkSessionDeclaration";
CREATE CONSTRAINT TRIGGER trg_declaration_approval AFTER UPDATE ON "TaskWorkSessionDeclaration"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fn_check_declaration_approval();

-- ─── 6. Row-level security: firm isolation, per-command (no UPDATE/DELETE policy on the append-only ledger) ──────────
ALTER TABLE "TaskWorkSessionAdjustment" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskWorkSessionAdjustment";
DROP POLICY IF EXISTS "firm_select" ON "TaskWorkSessionAdjustment";
DROP POLICY IF EXISTS "firm_insert" ON "TaskWorkSessionAdjustment";
CREATE POLICY "firm_select" ON "TaskWorkSessionAdjustment" FOR SELECT USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_insert" ON "TaskWorkSessionAdjustment" FOR INSERT WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "TaskWorkSessionDeclaration" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskWorkSessionDeclaration";
DROP POLICY IF EXISTS "firm_select" ON "TaskWorkSessionDeclaration";
DROP POLICY IF EXISTS "firm_insert" ON "TaskWorkSessionDeclaration";
DROP POLICY IF EXISTS "firm_update" ON "TaskWorkSessionDeclaration";
CREATE POLICY "firm_select" ON "TaskWorkSessionDeclaration" FOR SELECT USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_insert" ON "TaskWorkSessionDeclaration" FOR INSERT WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_update" ON "TaskWorkSessionDeclaration" FOR UPDATE
  USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- ─── 7. Least-privilege grants (a default ACL may have granted ALL on the new tables: revoke explicitly) ────────────
-- archos_platform keeps DELETE/TRUNCATE only for tenant offboarding (guarded by fn_work_session_purge_allowed()).
DO $$
DECLARE r text;
BEGIN
  -- Runtime / tenant roles (never purge). The *_staging_* names are the staging environment's own login/tenant roles.
  -- Roles that do not exist in this cluster are skipped. The table OWNER (migration / DBA identity) is intentionally not touched.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "TaskWorkSessionAdjustment", "TaskWorkSessionDeclaration" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT ON TABLE "TaskWorkSessionAdjustment" TO %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE "TaskWorkSessionDeclaration" TO %I', r);
      IF r NOT IN ('archos_platform', 'archos_staging_platform') THEN
        EXECUTE format('REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE "TaskWorkSession" FROM %I', r);
      END IF;
    END IF;
  END LOOP;
  -- Platform roles keep DELETE/TRUNCATE only for tenant offboarding (still guarded by fn_work_session_purge_allowed()).
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT DELETE, TRUNCATE ON TABLE "TaskWorkSessionAdjustment", "TaskWorkSessionDeclaration" TO %I', r);
    END IF;
  END LOOP;
END $$;
