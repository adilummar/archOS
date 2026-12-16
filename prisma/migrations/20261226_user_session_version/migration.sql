-- SEC-02 (audit 16 Dec 2026): firm users' sessions can be ended from the server, like PlatformAdmin's.
-- User.sessionVersion is sealed into the archos_session cookie at sign-in and checked on every request. Signing out, changing
-- one's password, and a password reset by an Admin or the platform raise it, so every older cookie (and any copy) stops working.
-- Existing rows get 1, which is also what a cookie sealed before this change counts as, so nobody is signed out by deploying it.
-- Idempotent. "User" keeps its existing RLS policies and table-level grants; a new column needs no policy of its own.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "sessionVersion" INTEGER NOT NULL DEFAULT 1;
