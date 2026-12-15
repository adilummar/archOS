-- Task comments with @mentions (task panel Timeline).
-- ADDITIVE: one new tenant table. Nothing existing is changed or dropped.
-- Idempotent: safe to re-run.
-- Rollback: DROP TABLE "TaskComment"; (its comments would be lost).

CREATE TABLE IF NOT EXISTS "TaskComment" (
  "id"               TEXT NOT NULL,
  "firmId"           TEXT NOT NULL,
  "taskId"           TEXT NOT NULL,
  "authorId"         TEXT NOT NULL,
  "body"             TEXT NOT NULL,
  "mentionedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt"        TIMESTAMP(3),
  "deletedById"      TEXT,
  CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TaskComment_body_check" CHECK (COALESCE(length(btrim("body")) BETWEEN 1 AND 2000, false)),
  CONSTRAINT "TaskComment_mentions_check" CHECK (COALESCE(cardinality("mentionedUserIds") <= 20, false))
);
CREATE INDEX IF NOT EXISTS "TaskComment_firmId_taskId_createdAt_idx" ON "TaskComment"("firmId", "taskId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskComment_taskId_fkey') THEN
    ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey"
      FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskComment_authorId_fkey') THEN
    ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_authorId_fkey"
      FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── Row-level security: firm isolation, and the comment's task must belong to the same firm ────────────────────────
ALTER TABLE "TaskComment" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskComment";
CREATE POLICY "firm_isolation" ON "TaskComment" FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK (
    "firmId" = current_setting('app.current_firm_id', true)
    AND EXISTS (SELECT 1 FROM "Task" t WHERE t."id" = "taskId" AND t."firmId" = current_setting('app.current_firm_id', true))
  );

-- ─── Least-privilege grants (no DELETE: comments are soft-deleted; roles absent from this cluster are skipped) ──────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', 'TaskComment', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE %I TO %I', 'TaskComment', r);
    END IF;
  END LOOP;
END $$;
