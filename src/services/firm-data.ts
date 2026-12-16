/**
 * Every table that holds a firm's data, in the order it can be deleted (what points at a row goes before the row). The permanent delete
 * and the data export both follow this list. test_firm_archive.ts fails when a table with a firmId is missing from it.
 */
import type { Prisma } from "@prisma/client";

export interface FirmTable {
  table: string;
  /** File name in the export; absent = not exported (how the app is set up, not the firm's records). */
  file?: string;
  /** For a table without a firmId: how to find the firm's rows. They are deleted together with their parent. */
  via?: { column: string; parent: string };
}

export const FIRM_TABLES: readonly FirmTable[] = [
  { table: "TaskWorkSessionAdjustment", file: "Work time corrections" },
  { table: "TaskWorkSessionDeclaration", file: "Work time declarations" },
  { table: "TaskWorkSession", file: "Work time" },
  { table: "AttendanceCorrectionRequest", file: "Attendance corrections" },
  { table: "MeetingActionItemReview" },
  { table: "MeetingActionItem", file: "Meeting action items" },
  { table: "MeetingMinutesRevision", file: "Meeting minutes history" },
  { table: "MeetingScheduleChange", file: "Meeting date changes" },
  { table: "MeetingAttendee", file: "Meeting attendees", via: { column: "meetingId", parent: "Meeting" } },
  { table: "SiteIssueCheck", file: "Site issue checks" },
  { table: "SiteIssue", file: "Site issues" },
  { table: "SiteReport", file: "Site reports" },
  { table: "SiteVisitScheduleChange", file: "Site visit date changes" },
  { table: "SiteVisitAttendee", file: "Site visit attendees", via: { column: "siteVisitId", parent: "SiteVisit" } },
  { table: "SiteVisit", file: "Site visits" },
  { table: "Meeting", file: "Meetings" },
  { table: "SiteVisitType", file: "Site visit types" },
  { table: "MeetingType", file: "Meeting types" },
  { table: "TaskAssignmentOverride", file: "Task due date exceptions" },
  { table: "TaskReviewCycle", file: "Task reviews", via: { column: "taskId", parent: "Task" } },
  { table: "TaskRevision", file: "Task revisions" },
  { table: "TaskClientRevisionEvent", file: "Client revision history" },
  { table: "TaskClientRevision", file: "Client revisions" },
  { table: "TaskComment", file: "Task comments" },
  { table: "Subtask", file: "Subtasks", via: { column: "taskId", parent: "Task" } },
  { table: "Task", file: "Tasks" },
  { table: "TimeLog", file: "Time logs" },
  { table: "TaskTimeSegment", file: "Attendance time per task", via: { column: "sessionId", parent: "AttendanceSession" } },
  { table: "BreakRecord", file: "Breaks", via: { column: "sessionId", parent: "AttendanceSession" } },
  { table: "AttendanceWorkInterval", file: "Attendance check-ins", via: { column: "sessionId", parent: "AttendanceSession" } },
  { table: "AttendanceSession", file: "Attendance" },
  { table: "ActivityLog", file: "Activity log" },
  { table: "AlertState" },
  { table: "AlertRule" },
  { table: "LeaveAdjustment", file: "Extra leave" },
  { table: "LeaveAllowance", file: "Leave allowances" },
  { table: "LeaveType", file: "Leave types" },
  { table: "LeaveRequest", file: "Leave" },
  { table: "FirmHoliday", file: "Holidays" },
  // Before the consultants it may point at (else deleting them would set contractorId to null row by row).
  { table: "ConsultantPayment", file: "Consultant payments" },
  { table: "ProjectContractor", file: "Project consultants" },
  { table: "ProjectStaff", file: "Project team", via: { column: "projectId", parent: "Project" } },
  { table: "InvoiceReminder", file: "Payment reminders" },
  { table: "ReceiptAllocation", file: "Payments received per invoice" },
  { table: "CreditNote", file: "Credit notes" },
  { table: "Receipt", file: "Payments received" },
  { table: "InvoiceLine", file: "Invoice lines" },
  { table: "Invoice", file: "Invoices" },
  { table: "InvoiceSettings" },
  { table: "Expense", file: "Expenses" },
  { table: "FirmCost", file: "Fixed costs" },
  { table: "VariationOrder", file: "Extra work" },
  { table: "PaymentMilestone", file: "Payment schedules" },
  { table: "ProjectFeeChange", file: "Fee changes" },
  { table: "ProjectStage", file: "Project stages", via: { column: "projectId", parent: "Project" } },
  { table: "ProjectDraft" },
  { table: "Proposal", file: "Proposals" },
  { table: "ProposalSettings" },
  { table: "LeadNote", file: "Lead notes" },
  { table: "Lead", file: "Leads" },
  { table: "Project", file: "Projects" },
  { table: "ProjectCategory", file: "Project categories" },
  { table: "ProjectTemplate", file: "Templates" },
  { table: "Client", file: "Clients" },
  { table: "UserProfile", file: "Team profiles" },
  { table: "User", file: "Team" },
  { table: "FirmNote" },
  { table: "Subscription" },
];

/** Kept when a firm is deleted: the accounts and the log of who did what. */
export const KEPT_TABLES: readonly string[] = ["BillingInvoice", "PlatformAuditLog"];

/**
 * Deletes the firm and everything above, inside the caller's transaction. The purge flag is transaction-local, and the guards of the
 * permanent histories honour it only for the platform role.
 */
export async function purgeFirm(tx: Prisma.TransactionClient, firmId: string) {
  await tx.$executeRawUnsafe(`SET LOCAL archos.tenant_purge = 'on'`);
  for (const { table, via } of FIRM_TABLES) {
    // A subscription goes with the firm itself (cascade): the platform role may not delete one.
    if (!via && table !== "Subscription") await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "firmId" = $1`, firmId);
  }
  return tx.firm.delete({ where: { id: firmId }, select: { id: true } });
}
