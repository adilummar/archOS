/**
 * Site reports: what happened on site on a given day. A SEPARATE record from a site visit; it may optionally link to a visit of the
 * same project. Admin / Team Lead (own projects) can do everything; Staff can create reports on projects they belong to and edit or
 * delete only their OWN; staff can view the reports of their projects. Accounts: counts only (see getEventCounts).
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { allocateSiteVisitCodeTx, httpError } from "./event.service";
import { getTodayInTimezone, localTimeToUtc } from "@/lib/timezone";
import { leadProjectScope } from "@/lib/lead-scope";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isAdminRole = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e: any) { throw translateWorkSessionDbError(e); }
}

type Access = { view: boolean; manage: boolean; member: boolean };
async function accessTo(tx: AuthTx, ctx: AuthContext, projectId: string): Promise<{ project: { id: string; status: string }; access: Access }> {
  const project = await tx.project.findFirst({
    where: { id: projectId, firmId: ctx.firmId },
    select: { id: true, status: true, teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } },
  });
  if (!project) throw httpError("Project not found", 404);
  const member = project.staffMembers.some((m) => m.userId === ctx.userId);
  if (isAdminRole(ctx)) return { project, access: { view: true, manage: true, member: true } };
  if (ctx.role === "team_lead") {
    const ok = project.teamLeadId === ctx.userId || member;
    return { project, access: { view: ok, manage: ok, member: ok } };
  }
  if (ctx.role === "staff") return { project, access: { view: member, manage: false, member } };
  throw httpError("Forbidden", 403);
}
function text(v: unknown, label: string, max = 4000): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw httpError(`${label} must be text`, 422);
  const t = v.trim();
  if (t.length > max) throw httpError(`${label} is too long`, 422);
  return t === "" ? null : t;
}
function workers(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 100000) throw httpError("Workers present must be a whole number, 0 or more", 422);
  return v;
}
function validDate(v: unknown): string {
  if (typeof v !== "string" || !DATE_RE.test(v) || isNaN(new Date(v + "T00:00:00Z").getTime())) throw httpError("Invalid date (expected YYYY-MM-DD)", 422);
  return v;
}
// ─── Visit-report details (arrived / left, decisions, follow-up priority, next visit date) ──────────────────────────
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PRIORITIES = ["low", "medium", "high"];
function optTime(v: unknown, label: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (typeof v !== "string" || !TIME_RE.test(v)) throw httpError(`${label} must be a time (HH:MM)`, 422);
  return v;
}
/** Validated detail fields from input; undefined keys are left out. `base` is the stored row (for the arrived < left check). */
function details(input: Record<string, any>, base?: { arrivedTime: string | null; leftTime: string | null }) {
  const data: Record<string, unknown> = {};
  const a = optTime(input.arrivedTime, "Arrived"); if (a !== undefined) data.arrivedTime = a;
  const l = optTime(input.leftTime, "Left"); if (l !== undefined) data.leftTime = l;
  const arrived = (a !== undefined ? a : base?.arrivedTime) ?? null, left = (l !== undefined ? l : base?.leftTime) ?? null;
  if (arrived && left && left <= arrived) throw httpError("Left must be later than arrived", 422);
  const dec = text(input.decisions, "Decisions"); if (dec !== undefined) data.decisions = dec;
  if (input.followUpPriority !== undefined) {
    if (input.followUpPriority !== null && input.followUpPriority !== "" && !PRIORITIES.includes(input.followUpPriority)) throw httpError("Follow-up priority must be low, medium or high", 422);
    data.followUpPriority = input.followUpPriority || null;
  }
  if (input.nextVisitDate !== undefined) data.nextVisitDate = input.nextVisitDate === null || input.nextVisitDate === "" ? null : validDate(input.nextVisitDate);
  return data;
}

/**
 * Keeps the follow-up visit in step with the report's next visit date (owner decision C1: also when Staff write the report).
 *  - date set, no follow-up yet        -> a scheduled visit "Follow-up: <visit>" with the source visit's team, place, type and time
 *  - date changed, follow-up scheduled -> the follow-up is rescheduled (kept in its schedule history)
 *  - date cleared, follow-up scheduled -> cancelled when cancelNextVisit is true, otherwise kept and unlinked
 * A follow-up that was already held or cancelled is left alone (a new date then creates a new follow-up).
 */
async function syncNextVisit(tx: AuthTx, ctx: AuthContext, report: any, prevDate: string | null, cancelNextVisit: boolean) {
  const nextDate: string | null = report.nextVisitDate ?? null;
  if (nextDate === prevDate) return report; // only a CHANGED date acts (an unrelated save never re-creates a follow-up)
  const tz = (await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { timezone: true } }))?.timezone || "Asia/Kolkata";
  const linked = report.nextVisitId ? await tx.siteVisit.findFirst({ where: { id: report.nextVisitId, firmId: ctx.firmId } }) : null;
  const logVisit = (id: string, action: string, description: string, metadata: object = {}) =>
    tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: report.projectId, entity: "site_visit", entityId: id, action, description, metadata: { ...metadata, fromSiteReportId: report.id } as any } });

  if (linked && linked.status === "scheduled") {
    if (!nextDate) {
      if (cancelNextVisit) {
        const reason = "Next visit date removed from the site report";
        await tx.siteVisit.update({ where: { id: linked.id }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: reason } });
        await logVisit(linked.id, "cancelled", `Site visit cancelled: ${linked.purpose}`, { reason });
      }
      return tx.siteReport.update({ where: { id: report.id }, data: { nextVisitId: null } });
    }
    if (nextDate !== linked.date) {
      if (nextDate < getTodayInTimezone(tz)) throw httpError("The next visit date cannot be in the past", 422);
      await tx.siteVisitScheduleChange.create({ data: { firmId: ctx.firmId, siteVisitId: linked.id, fromDate: linked.date, fromTime: linked.time, fromDuration: linked.durationMinutes, toDate: nextDate, toTime: linked.time, toDuration: linked.durationMinutes, reason: "Next visit date changed in the site report", changedById: ctx.userId } });
      await tx.siteVisit.update({ where: { id: linked.id }, data: { date: nextDate, startsAt: localTimeToUtc(nextDate, linked.time, tz) } });
      await logVisit(linked.id, "rescheduled", `Site visit rescheduled from ${linked.date} to ${nextDate} (next visit date in the site report)`);
    }
    return report;
  }
  if (!nextDate) return linked ? tx.siteReport.update({ where: { id: report.id }, data: { nextVisitId: null } }) : report;

  // create the follow-up
  if (nextDate < getTodayInTimezone(tz)) throw httpError("The next visit date cannot be in the past", 422);
  const project = await tx.project.findFirst({ where: { id: report.projectId, firmId: ctx.firmId }, select: { status: true, teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } } });
  if (!project || project.status === "cancelled") throw httpError("Cannot schedule a follow-up visit on a cancelled project", 409, "PROJECT_CANCELLED");
  const source = report.siteVisitId ? await tx.siteVisit.findFirst({ where: { id: report.siteVisitId, firmId: ctx.firmId }, include: { attendees: { select: { userId: true } } } }) : null;
  const time = source?.time ?? "10:00";
  const purpose = `Follow-up: ${source?.purpose ?? "site visit"}`.slice(0, 200);
  const members = new Set([...(project.teamLeadId ? [project.teamLeadId] : []), ...project.staffMembers.map((m) => m.userId)]);
  const activeAdmins = source ? new Set((await tx.user.findMany({ where: { firmId: ctx.firmId, status: "active", role: "admin", id: { in: source.attendees.map((a) => a.userId) } }, select: { id: true } })).map((u) => u.id)) : new Set<string>();
  const attendeeIds = (source?.attendees ?? []).map((a) => a.userId).filter((u) => members.has(u) || activeAdmins.has(u));
  const assigneeId = source?.assigneeId && (members.has(source.assigneeId) || activeAdmins.has(source.assigneeId)) ? source.assigneeId : null;
  const visit = await tx.siteVisit.create({
    data: {
      firmId: ctx.firmId, projectId: report.projectId, purpose, date: nextDate, time, startsAt: localTimeToUtc(nextDate, time, tz),
      durationMinutes: source?.durationMinutes ?? 120, location: source?.location ?? null, locationLink: source?.locationLink ?? null,
      visitTypeId: source?.visitTypeId ?? null, assigneeId, clientAttending: false, createdById: ctx.userId,
      code: await allocateSiteVisitCodeTx(tx, ctx.firmId),
    },
  });
  if (attendeeIds.length) await tx.siteVisitAttendee.createMany({ data: attendeeIds.map((userId) => ({ siteVisitId: visit.id, userId })) });
  await logVisit(visit.id, "scheduled", `Site visit scheduled: ${purpose} on ${nextDate} ${time} (next visit date in the site report)`, { date: nextDate, time, attendees: attendeeIds.length });
  return tx.siteReport.update({ where: { id: report.id }, data: { nextVisitId: visit.id } });
}

async function assertVisitLink(tx: AuthTx, ctx: AuthContext, projectId: string, siteVisitId: unknown) {
  if (siteVisitId === undefined || siteVisitId === null) return;
  if (typeof siteVisitId !== "string") throw httpError("Invalid site visit", 422);
  const v = await tx.siteVisit.findFirst({ where: { id: siteVisitId, firmId: ctx.firmId, projectId }, select: { id: true } });
  if (!v) throw httpError("The linked site visit must belong to the same project", 422);
}
async function withAuthor(tx: AuthTx, rows: any[], ctx: AuthContext) {
  const authors = await tx.user.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.reportedById as string))) }, firmId: ctx.firmId }, select: { id: true, name: true } });
  const n = new Map(authors.map((a) => [a.id, a.name]));
  return rows.map((r) => ({
    ...r,
    reportedByName: n.get(r.reportedById) ?? null,
    canManage: isAdminRole(ctx) || ctx.role === "team_lead" || r.reportedById === ctx.userId,
  }));
}
function log(tx: AuthTx, ctx: AuthContext, projectId: string, id: string, action: string, description: string, metadata: object = {}) {
  return tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "site_report", entityId: id, action, description, metadata: metadata as any } });
}

export async function listSiteReports(ctx: AuthContext, opts: { projectId?: string; siteVisitId?: string } = {}) {
  return withAuthTx(ctx, async (tx) => {
    const where: any = { firmId: ctx.firmId };
    if (opts.projectId) {
      const { access } = await accessTo(tx, ctx, opts.projectId);
      if (!access.view) throw httpError("Project not found", 404);
      where.projectId = opts.projectId;
    } else if (!isAdminRole(ctx)) {
      if (ctx.role !== "team_lead" && ctx.role !== "staff") throw httpError("Forbidden", 403);
      const ids = ctx.role === "staff"
        ? (await tx.projectStaff.findMany({ where: { userId: ctx.userId, status: "active", project: { firmId: ctx.firmId } }, select: { projectId: true } })).map((r) => r.projectId)
        : (await tx.project.findMany({ where: { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) }, select: { id: true } })).map((r) => r.id);
      where.projectId = { in: ids };
    }
    if (opts.siteVisitId) where.siteVisitId = opts.siteVisitId;
    const rows = await tx.siteReport.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: 1000 });
    return withAuthor(tx, rows, ctx);
  });
}

export async function createSiteReport(ctx: AuthContext, projectId: string, input: Record<string, any>) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { project, access } = await accessTo(tx, ctx, projectId);
    if (!access.view || !(access.manage || access.member)) throw httpError("Project not found", 404);
    if (project.status === "cancelled") throw httpError("Cannot add a site report to a cancelled project", 409, "PROJECT_CANCELLED");
    const work = typeof input.workCompleted === "string" ? input.workCompleted.trim() : "";
    if (!work) throw httpError("Work completed is required", 422);
    const date = validDate(input.date);
    await assertVisitLink(tx, ctx, projectId, input.siteVisitId);
    const row = await tx.siteReport.create({
      data: {
        firmId: ctx.firmId, projectId, siteVisitId: input.siteVisitId ?? null, date, reportedById: ctx.userId, workCompleted: work,
        weather: text(input.weather, "Weather", 200) ?? null, mistakesOrIssues: text(input.mistakesOrIssues, "Issues") ?? null,
        materialsReceived: text(input.materialsReceived, "Materials") ?? null, workersPresent: workers(input.workersPresent) ?? null,
        ...details(input),
      },
    });
    await log(tx, ctx, projectId, row.id, "created", `Site report added for ${date}`, { siteVisitId: row.siteVisitId });
    const synced = await syncNextVisit(tx, ctx, row, null, false);
    return (await withAuthor(tx, [synced], ctx))[0];
  }));
}

async function loadOwned(tx: AuthTx, ctx: AuthContext, id: string) {
  const row = await tx.siteReport.findFirst({ where: { id, firmId: ctx.firmId } });
  if (!row) throw httpError("Site report not found", 404);
  const { access } = await accessTo(tx, ctx, row.projectId);
  if (!access.view) throw httpError("Site report not found", 404);
  if (!(access.manage || row.reportedById === ctx.userId)) throw httpError("Forbidden: you can only change your own reports", 403);
  return row;
}

export async function updateSiteReport(ctx: AuthContext, id: string, input: Record<string, any>) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const row = await loadOwned(tx, ctx, id);
    const data: any = {};
    if (input.workCompleted !== undefined) {
      const w = typeof input.workCompleted === "string" ? input.workCompleted.trim() : "";
      if (!w) throw httpError("Work completed cannot be empty", 422);
      data.workCompleted = w;
    }
    if (input.date !== undefined) data.date = validDate(input.date);
    for (const [k, label, max] of [["weather", "Weather", 200], ["mistakesOrIssues", "Issues", 4000], ["materialsReceived", "Materials", 4000]] as const) {
      const v = text(input[k], label, max);
      if (v !== undefined) data[k] = v;
    }
    const w = workers(input.workersPresent);
    if (w !== undefined) data.workersPresent = w;
    if (input.siteVisitId !== undefined) { await assertVisitLink(tx, ctx, row.projectId, input.siteVisitId); data.siteVisitId = input.siteVisitId; }
    Object.assign(data, details(input, row));
    if (!Object.keys(data).length) throw httpError("Nothing to update", 422);
    const updated = await tx.siteReport.update({ where: { id }, data });
    await log(tx, ctx, row.projectId, id, "updated", `Site report updated (${row.date})`, { fields: Object.keys(data) });
    const synced = await syncNextVisit(tx, ctx, updated, row.nextVisitDate ?? null, input.cancelNextVisit === true);
    return (await withAuthor(tx, [synced], ctx))[0];
  }));
}

export async function deleteSiteReport(ctx: AuthContext, id: string) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const row = await loadOwned(tx, ctx, id);
    await tx.siteReport.delete({ where: { id } });
    await log(tx, ctx, row.projectId, id, "deleted", `Site report deleted (${row.date})`, { snapshot: JSON.parse(JSON.stringify(row)) });
    return { success: true, id };
  }));
}
