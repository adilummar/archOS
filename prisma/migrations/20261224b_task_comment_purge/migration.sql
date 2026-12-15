-- Task comments (20261224) granted no DELETE to anyone, so a firm's permanent delete (Super Admin, platform role) failed on a firm
-- whose tasks have comments. The platform role may now remove them, like every other firm table; the app roles still cannot delete.
-- Rollback: REVOKE DELETE ON TABLE "TaskComment" FROM archos_platform, archos_staging_platform;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT DELETE ON TABLE %I TO %I', 'TaskComment', r);
    END IF;
  END LOOP;
END $$;
