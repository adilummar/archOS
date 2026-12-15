-- Migration: 20261022_add_project_category
-- Adds firm-scoped ProjectCategory model, Project category relation, RLS policies, and role grants

-- 1. Create ProjectCategory Table
CREATE TABLE IF NOT EXISTS "ProjectCategory" (
  "id" TEXT NOT NULL,
  "firmId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ProjectCategory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectCategory_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 2. Create Unique and Performance Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectCategory_firmId_name_key" ON "ProjectCategory"("firmId", "name");
CREATE INDEX IF NOT EXISTS "ProjectCategory_firmId_idx" ON "ProjectCategory"("firmId");
CREATE INDEX IF NOT EXISTS "ProjectCategory_firmId_isActive_idx" ON "ProjectCategory"("firmId", "isActive");

-- 3. Extend Project Table with categoryId
ALTER TABLE "Project"
  ADD COLUMN IF NOT EXISTS "categoryId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Project_categoryId_fkey') THEN
    ALTER TABLE "Project"
      ADD CONSTRAINT "Project_categoryId_fkey"
      FOREIGN KEY ("categoryId") REFERENCES "ProjectCategory"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Project_categoryId_idx" ON "Project"("categoryId");

-- 4. Enable Row-Level Security (RLS) on ProjectCategory
ALTER TABLE "ProjectCategory" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "firm_isolation" ON "ProjectCategory";
CREATE POLICY "firm_isolation" ON "ProjectCategory"
  FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- 5. Grant Permissions to Database Roles
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app_role') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "ProjectCategory" TO archos_app_role';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_runtime') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "ProjectCategory" TO archos_runtime';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_platform') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "ProjectCategory" TO archos_platform';
  END IF;
END $$;
