-- Payment release (owner, 2026-12-15): a payment can hold back a stage of the project until it is paid.
--  - releasesStageId: the stage this payment releases. Its tasks cannot be started while the payment is unpaid.
--  - paid by hand: Admin or Accounts mark the payment paid (day + note, who and when). Receipts that settle its invoice also count as paid.
--  - released by hand: an Admin may release the stage before payment (with a reason), for an emergency.
-- Additive only: new nullable columns, an index and the same-project check extended to the new stage link. Nothing existing changes.
-- Rollback: ALTER TABLE "PaymentMilestone" DROP COLUMN "releasesStageId", DROP COLUMN "paidMarkedOn", DROP COLUMN "paidMarkedAt",
--   DROP COLUMN "paidMarkedById", DROP COLUMN "paidMarkNote", DROP COLUMN "holdReleasedAt", DROP COLUMN "holdReleasedById", DROP COLUMN "holdReleaseReason";
--   then re-run the fn_project_money_guard of 20261222_payment_schedule.

ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "releasesStageId" TEXT;
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "paidMarkedOn" TEXT;
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "paidMarkedAt" TIMESTAMP(3);
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "paidMarkedById" TEXT;
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "paidMarkNote" TEXT NOT NULL DEFAULT '';
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "holdReleasedAt" TIMESTAMP(3);
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "holdReleasedById" TEXT;
ALTER TABLE "PaymentMilestone" ADD COLUMN IF NOT EXISTS "holdReleaseReason" TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS "PaymentMilestone_releasesStageId_idx" ON "PaymentMilestone"("releasesStageId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('PaymentMilestone_releasesStageId_fkey', 'FOREIGN KEY ("releasesStageId") REFERENCES "ProjectStage"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('PaymentMilestone_paidMarkedById_fkey', 'FOREIGN KEY ("paidMarkedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('PaymentMilestone_holdReleasedById_fkey', 'FOREIGN KEY ("holdReleasedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('PaymentMilestone_paidMarkedOn_check', 'CHECK ("paidMarkedOn" IS NULL OR "paidMarkedOn" ~ ''^\d{4}-\d{2}-\d{2}$'')')
  ) AS t(cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE "PaymentMilestone" ADD CONSTRAINT %I %s', c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- Same function as 20261222, plus: the released stage must also be a stage of the payment's project.
CREATE OR REPLACE FUNCTION fn_project_money_guard() RETURNS trigger AS $$
DECLARE f text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_IMMUTABLE_FIELD: the project of a payment record cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "firmId" INTO f FROM "Project" WHERE "id" = NEW."projectId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_FIRM: the project must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'PaymentMilestone' AND to_jsonb(NEW)->>'stageId' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "ProjectStage" WHERE "id" = to_jsonb(NEW)->>'stageId' AND "projectId" = NEW."projectId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_STAGE: the stage must belong to the same project' USING ERRCODE = 'AW014';
  END IF;
  IF TG_TABLE_NAME = 'PaymentMilestone' AND to_jsonb(NEW)->>'releasesStageId' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "ProjectStage" WHERE "id" = to_jsonb(NEW)->>'releasesStageId' AND "projectId" = NEW."projectId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_STAGE: the released stage must belong to the same project' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
