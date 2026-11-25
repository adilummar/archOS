-- Migration: 20261025_staff_deactivation_project_lifecycle
-- Adds status, assignedAt, deactivatedAt to ProjectStaff and creates appropriate indexes

-- 1. Extend ProjectStaff with lifecycle fields
ALTER TABLE "ProjectStaff"
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS "deactivatedAt" TIMESTAMP(3);

-- 2. Create Indexes for ProjectStaff status lookups
CREATE INDEX IF NOT EXISTS "ProjectStaff_projectId_status_idx" ON "ProjectStaff"("projectId", "status");
CREATE INDEX IF NOT EXISTS "ProjectStaff_userId_status_idx" ON "ProjectStaff"("userId", "status");

-- 3. Automatic reconciliation: If a user is already discontinued in the firm, set their existing project memberships to inactive
UPDATE "ProjectStaff" ps
SET "status" = 'inactive',
    "deactivatedAt" = COALESCE(u."discontinuedAt", CURRENT_TIMESTAMP)
FROM "User" u
WHERE ps."userId" = u."id"
  AND u."status" = 'discontinued'
  AND ps."status" = 'active';
