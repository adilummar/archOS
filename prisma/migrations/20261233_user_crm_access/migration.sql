-- ROLE-05 (owner, 2026-12-17): Leads (CRM) are for Admins and for the people an Admin gives access to.
-- Additive: everyone starts without the grant; Admins need none.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "crmAccess" BOOLEAN NOT NULL DEFAULT false;
