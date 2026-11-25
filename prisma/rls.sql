GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO archos_app_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO archos_app_role;

ALTER TABLE "Firm" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Client" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Project" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectStaff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectStage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Task" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Subtask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TimeLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AttendanceSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskTimeSegment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BreakRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TemplateStage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TemplateTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskReviewCycle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskAssignmentOverride" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "firm_isolation" ON "Firm";
DROP POLICY IF EXISTS "firm_isolation" ON "User";
DROP POLICY IF EXISTS "firm_isolation" ON "Client";
DROP POLICY IF EXISTS "firm_isolation" ON "Project";
DROP POLICY IF EXISTS "firm_isolation" ON "Task";
DROP POLICY IF EXISTS "firm_isolation" ON "TimeLog";
DROP POLICY IF EXISTS "firm_isolation" ON "ActivityLog";
DROP POLICY IF EXISTS "firm_isolation" ON "AttendanceSession";
DROP POLICY IF EXISTS "firm_isolation" ON "ProjectTemplate";
DROP POLICY IF EXISTS "firm_isolation" ON "TaskAssignmentOverride";

DROP POLICY IF EXISTS "parent_isolation" ON "ProjectStaff";
DROP POLICY IF EXISTS "parent_isolation" ON "ProjectStage";
DROP POLICY IF EXISTS "parent_isolation" ON "Subtask";
DROP POLICY IF EXISTS "parent_isolation" ON "TaskTimeSegment";
DROP POLICY IF EXISTS "parent_isolation" ON "BreakRecord";
DROP POLICY IF EXISTS "parent_isolation" ON "TemplateStage";
DROP POLICY IF EXISTS "parent_isolation" ON "TemplateTask";
DROP POLICY IF EXISTS "parent_isolation" ON "TaskReviewCycle";

CREATE POLICY "firm_isolation" ON "Firm" FOR ALL USING (id = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "User" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "Client" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "Project" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "Task" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "TimeLog" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "ActivityLog" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "AttendanceSession" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "ProjectTemplate" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_isolation" ON "TaskAssignmentOverride" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true));

CREATE POLICY "parent_isolation" ON "ProjectStaff" FOR ALL USING (EXISTS (SELECT 1 FROM "Project" WHERE id = "projectId" AND "firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "ProjectStage" FOR ALL USING (EXISTS (SELECT 1 FROM "Project" WHERE id = "projectId" AND "firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "Subtask" FOR ALL USING (EXISTS (SELECT 1 FROM "Task" WHERE id = "taskId" AND "firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "TaskTimeSegment" FOR ALL USING (EXISTS (SELECT 1 FROM "AttendanceSession" WHERE id = "sessionId" AND "firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "BreakRecord" FOR ALL USING (EXISTS (SELECT 1 FROM "AttendanceSession" WHERE id = "sessionId" AND "firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "TemplateStage" FOR ALL USING (EXISTS (SELECT 1 FROM "ProjectTemplate" WHERE id = "templateId" AND "firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "TemplateTask" FOR ALL USING (EXISTS (SELECT 1 FROM "TemplateStage" ts JOIN "ProjectTemplate" pt ON ts."templateId" = pt.id WHERE ts.id = "stageId" AND pt."firmId" = current_setting('app.current_firm_id', true)));
CREATE POLICY "parent_isolation" ON "TaskReviewCycle" FOR ALL USING (EXISTS (SELECT 1 FROM "Task" WHERE id = "taskId" AND "firmId" = current_setting('app.current_firm_id', true)));

ALTER TABLE "ProjectCategory" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "ProjectCategory";
CREATE POLICY "firm_isolation" ON "ProjectCategory" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- Task work sessions (see migration 20261111_task_work_sessions)
ALTER TABLE "TaskWorkSession" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskWorkSession";
CREATE POLICY "firm_isolation" ON "TaskWorkSession" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "TaskRevision" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskRevision";
CREATE POLICY "firm_isolation" ON "TaskRevision" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- Post-completion client revisions (see migration 20261113_task_client_revisions)
ALTER TABLE "TaskClientRevision" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskClientRevision";
CREATE POLICY "firm_isolation" ON "TaskClientRevision" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "TaskClientRevisionEvent" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskClientRevisionEvent";
CREATE POLICY "firm_isolation" ON "TaskClientRevisionEvent" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- Meetings, site visits, site reports (see migration 20261126_meetings_site_visits)
ALTER TABLE "Meeting" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "Meeting";
CREATE POLICY "firm_isolation" ON "Meeting" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "SiteVisit" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "SiteVisit";
CREATE POLICY "firm_isolation" ON "SiteVisit" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "MeetingScheduleChange" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "MeetingScheduleChange";
CREATE POLICY "firm_isolation" ON "MeetingScheduleChange" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "SiteVisitScheduleChange" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "SiteVisitScheduleChange";
CREATE POLICY "firm_isolation" ON "SiteVisitScheduleChange" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "SiteReport" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "SiteReport";
CREATE POLICY "firm_isolation" ON "SiteReport" FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "MeetingAttendee" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parent_isolation" ON "MeetingAttendee";
CREATE POLICY "parent_isolation" ON "MeetingAttendee" FOR ALL
  USING (EXISTS (SELECT 1 FROM "Meeting" WHERE id = "meetingId" AND "firmId" = current_setting('app.current_firm_id', true)))
  WITH CHECK (EXISTS (SELECT 1 FROM "Meeting" WHERE id = "meetingId" AND "firmId" = current_setting('app.current_firm_id', true)));

ALTER TABLE "SiteVisitAttendee" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parent_isolation" ON "SiteVisitAttendee";
CREATE POLICY "parent_isolation" ON "SiteVisitAttendee" FOR ALL
  USING (EXISTS (SELECT 1 FROM "SiteVisit" WHERE id = "siteVisitId" AND "firmId" = current_setting('app.current_firm_id', true)))
  WITH CHECK (EXISTS (SELECT 1 FROM "SiteVisit" WHERE id = "siteVisitId" AND "firmId" = current_setting('app.current_firm_id', true)));
