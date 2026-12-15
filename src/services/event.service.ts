/**
 * Meetings and site visits: two SEPARATE records with the same lifecycle (scheduled -> held | cancelled), implemented once and
 * exposed per kind (see meeting.service.ts / sitevisit.service.ts). Everything runs through withAuthTx (RLS + explicit firm filters).
 *
 * Role matrix (project scope = projects the person leads or belongs to):
 *  - Admin: everything.  Team Lead: everything on their own projects.  Staff: VIEW site visits of projects they belong to, no writes;
 *    MEETINGS of their projects they may schedule, edit, reschedule and mark held (owner decision 2026-12-10), but a meeting is
 *    cancelled only by its organiser, the project's Team Lead or an Admin.  Accounts: counts only (no titles / notes).
 *    Anyone else / another team's lead: nothing (404).
 * Lifecycle: create / edit / reschedule / cancel / mark held only while `scheduled`; a held record is history (notes can be amended,
 * never deleted); cancelled is final and stays visible; permanent delete is Admin-only and only for cancelled records or a scheduled one
 * that was never rescheduled (entered by mistake). Overdue = still scheduled but its time has passed: it counts as scheduled and is flagged.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { getTodayInTimezone, localTimeToUtc } from "@/lib/timezone";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { leadProjectScope } from "@/lib/lead-scope";
import { isHttpUrl } from "@/lib/safe-link";

export type EventKind = "meeting" | "siteVisit";

interface KindConfig {
  model: string; table: string; attendee: string; change: string; fk: string;
  titleField: "title" | "purpose"; notesField: "outcome" | "observations";
  entity: string; label: string; feature: string; defaultDuration: number;
}
const CONFIG: Record<EventKind, KindConfig> = {
  meeting: { model: "meeting", table: "Meeting", attendee: "meetingAttendee", change: "meetingScheduleChange", fk: "meetingId", titleField: "title", notesField: "outcome", entity: "meeting", label: "Meeting", feature: "MEETINGS", defaultDuration: 60 },
  siteVisit: { model: "siteVisit", table: "SiteVisit", attendee: "siteVisitAttendee", change: "siteVisitScheduleChange", fk: "siteVisitId", titleField: "purpose", notesField: "observations", entity: "site_visit", label: "Site visit", feature: "SITE_REPORTS", defaultDuration: 120 },
};
export const MEETING_MODES = ["in_person", "phone", "google_meet", "teams"] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function httpError(message: string, statusCode: number, code?: string) {
  // safe: the message is written for the user (the API layer must not mask it as a possible database detail)
  return Object.assign(new Error(message), { statusCode, safe: true, ...(code ? { code } : {}) });
}
const nonSpace = (s: string) => s.replace(/\s/g, "").length;
const isAdminRole = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
const d = (tx: AuthTx, cfg: KindConfig) => (tx as any)[cfg.model];

/** Re-throws database guard-trigger / lock errors as safe 409s; leaves application errors untouched. */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e: any) { throw translateWorkSessionDbError(e); }
}

// ─── Scope ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** leadIds = projects the caller leads (Team Lead scope); staff manage MEETINGS of their projects (owner decision 2026-12-10). */
interface Scope { all: boolean; viewIds: Set<string>; manageIds: Set<string>; leadIds: Set<string> }

async function scopeOf(tx: AuthTx, ctx: AuthContext, kind?: EventKind): Promise<Scope> {
  if (isAdminRole(ctx)) return { all: true, viewIds: new Set(), manageIds: new Set(), leadIds: new Set() };
  if (ctx.role === "team_lead") {
    const rows = await tx.project.findMany({
      where: { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) },
      select: { id: true },
    });
    const ids = new Set(rows.map((r) => r.id));
    return { all: false, viewIds: ids, manageIds: ids, leadIds: ids };
  }
  if (ctx.role === "staff") {
    const rows = await tx.projectStaff.findMany({ where: { userId: ctx.userId, status: "active", project: { firmId: ctx.firmId } }, select: { projectId: true } });
    const ids = new Set(rows.map((r) => r.projectId));
    return { all: false, viewIds: ids, manageIds: kind === "meeting" ? ids : new Set(), leadIds: new Set() };
  }
  throw httpError("Forbidden", 403); // accounts and anything else: counts only (see getEventCounts)
}
const canView = (s: Scope, projectId: string) => s.all || s.viewIds.has(projectId);
const canManage = (s: Scope, projectId: string) => s.all || s.manageIds.has(projectId);

async function loadProject(tx: AuthTx, ctx: AuthContext, projectId: string) {
  const p = await tx.project.findFirst({
    where: { id: projectId, firmId: ctx.firmId },
    select: { id: true, name: true, status: true, teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } },
  });
  if (!p) throw httpError("Project not found", 404);
  return p;
}
async function firmTimezone(tx: AuthTx, firmId: string): Promise<string> {
  return (await tx.firm.findUnique({ where: { id: firmId }, select: { timezone: true } }))?.timezone || "Asia/Kolkata";
}
async function enabledFeatures(tx: AuthTx, firmId: string): Promise<string[]> {
  return (await tx.firm.findUnique({ where: { id: firmId }, select: { enabledFeatures: true } }))?.enabledFeatures ?? [];
}

// ─── Validation ──────────────────────────────────────────────────────────────────────────────────────────────────────
function validDate(v: unknown, label = "date"): string {
  if (typeof v !== "string" || !DATE_RE.test(v) || isNaN(new Date(v + "T00:00:00Z").getTime())) throw httpError(`Invalid ${label} (expected YYYY-MM-DD)`, 422);
  return v;
}
function validTime(v: unknown): string {
  if (typeof v !== "string" || !TIME_RE.test(v)) throw httpError("Invalid time (expected HH:MM)", 422);
  return v;
}
function validDuration(v: unknown, fallback: number): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 5 || v > 1440) throw httpError("Duration must be a whole number of minutes between 5 and 1440", 422);
  return v;
}
function optText(v: unknown, label: string, max = 4000): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw httpError(`${label} must be text`, 422);
  const t = v.trim();
  if (t.length > max) throw httpError(`${label} is too long`, 422);
  return t === "" ? null : t;
}
/** Meeting link: empty / null clears it; anything else must be an absolute http:// or https:// URL (never javascript:, data: ...). */
function linkText(v: unknown): string | null | undefined {
  const t = optText(v, "Meeting link", 1000);
  if (t === undefined || t === null) return t;
  if (!isHttpUrl(t)) throw httpError("Meeting link must be a web address starting with http:// or https://", 422);
  return t;
}
function reasonText(v: unknown): string {
  if (typeof v !== "string" || nonSpace(v) < 10) throw httpError("A reason of at least 10 characters is required", 422);
  return v.trim();
}
function idList(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x)) throw httpError("attendeeIds must be a list of user ids", 422);
  return Array.from(new Set(v as string[]));
}

/** Attendees must be firm users who belong to the project (member or lead) or are an Admin. */
async function assertAttendees(tx: AuthTx, ctx: AuthContext, project: Awaited<ReturnType<typeof loadProject>>, ids: string[]) {
  if (ids.length === 0) return;
  const users = await tx.user.findMany({ where: { id: { in: ids }, firmId: ctx.firmId, status: "active" }, select: { id: true, role: true } });
  const members = new Set(project.staffMembers.map((m) => m.userId));
  if (project.teamLeadId) members.add(project.teamLeadId);
  const ok = new Set(users.filter((u) => members.has(u.id) || u.role === "admin").map((u) => u.id));
  const bad = ids.filter((i) => !ok.has(i));
  if (bad.length) throw httpError("Attendees must be active members of the project (or an Admin)", 422);
}

// ─── Site visit extras (number, type, assignee, map link) ───────────────────────────────────────────────────────────
/**
 * Next SV-YYYY-NNN code for the firm. A transaction-scoped advisory lock serialises allocation per firm, so two visits
 * created at the same moment never get the same number (the unique (firmId, code) index is the backstop).
 */
export async function allocateSiteVisitCodeTx(tx: AuthTx, firmId: string): Promise<string> {
  return allocateCodeTx(tx, firmId, "siteVisit", "SV", "site-visit-code");
}
/** Next MT-YYYY-NNN meeting number for the firm (same locking as site visits). */
export async function allocateMeetingCodeTx(tx: AuthTx, firmId: string): Promise<string> {
  return allocateCodeTx(tx, firmId, "meeting", "MT", "meeting-code");
}
async function allocateCodeTx(tx: AuthTx, firmId: string, model: "siteVisit" | "meeting", letters: string, lockName: string): Promise<string> {
  await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))::text`, `${lockName}:${firmId}`);
  const year = new Date().getUTCFullYear();
  const prefix = `${letters}-${year}-`;
  const where = { firmId, code: { startsWith: prefix } };
  const rows = model === "meeting" ? await tx.meeting.findMany({ where, select: { code: true } }) : await tx.siteVisit.findMany({ where, select: { code: true } });
  const max = rows.reduce((m, r) => Math.max(m, Number((r.code ?? "").slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

// ─── Meeting extras (type, organiser, consultants) ──────────────────────────────────────────────────────────────────
/** Validates meetingTypeId / organiserId / consultants from input (undefined = not sent). The organiser must be a project member or an Admin. */
async function meetingExtras(tx: AuthTx, ctx: AuthContext, project: Awaited<ReturnType<typeof loadProject>>, input: Record<string, unknown>, current?: { meetingTypeId: string | null }) {
  const data: Record<string, unknown> = {};
  if (input.meetingTypeId !== undefined) {
    if (input.meetingTypeId === null || input.meetingTypeId === "") data.meetingTypeId = null;
    else {
      if (typeof input.meetingTypeId !== "string") throw httpError("Invalid meeting type", 422);
      const t = await tx.meetingType.findFirst({ where: { id: input.meetingTypeId, firmId: ctx.firmId }, select: { id: true, archivedAt: true } });
      if (!t || (t.archivedAt && current?.meetingTypeId !== t.id)) throw httpError("Unknown or archived meeting type", 422);
      data.meetingTypeId = t.id;
    }
  }
  if (input.organiserId !== undefined) {
    if (typeof input.organiserId !== "string" || !input.organiserId) throw httpError("A meeting needs an organiser", 422);
    try { await assertAttendees(tx, ctx, project, [input.organiserId]); } catch { throw httpError("The organiser must be an active member of the project (or an Admin)", 422); }
    data.organiserId = input.organiserId;
  }
  if (input.consultants !== undefined) {
    if (!Array.isArray(input.consultants) || (input.consultants as unknown[]).some((c) => typeof c !== "string")) throw httpError("Consultants must be a list of names", 422);
    const names: string[] = [];
    for (const raw of input.consultants as string[]) {
      const n = raw.trim().replace(/\s+/g, " ");
      if (!n) continue;
      if (n.length > 80) throw httpError("A consultant name can be at most 80 characters", 422);
      if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
    }
    if (names.length > 10) throw httpError("At most 10 consultants per meeting", 422);
    data.consultants = names;
  }
  return data;
}

/** Validates visitTypeId / assigneeId / locationLink from input (undefined = not sent). The assignee must be a project member or an Admin. */
async function siteVisitExtras(tx: AuthTx, ctx: AuthContext, project: Awaited<ReturnType<typeof loadProject>>, input: Record<string, any>, current?: { visitTypeId: string | null }) {
  const data: Record<string, unknown> = {};
  if (input.visitTypeId !== undefined) {
    if (input.visitTypeId === null || input.visitTypeId === "") data.visitTypeId = null;
    else {
      if (typeof input.visitTypeId !== "string") throw httpError("Invalid visit type", 422);
      const t = await tx.siteVisitType.findFirst({ where: { id: input.visitTypeId, firmId: ctx.firmId }, select: { id: true, archivedAt: true } });
      if (!t || (t.archivedAt && current?.visitTypeId !== t.id)) throw httpError("Unknown or archived visit type", 422);
      data.visitTypeId = t.id;
    }
  }
  if (input.assigneeId !== undefined) {
    if (input.assigneeId === null || input.assigneeId === "") data.assigneeId = null;
    else {
      if (typeof input.assigneeId !== "string") throw httpError("Invalid assignee", 422);
      try { await assertAttendees(tx, ctx, project, [input.assigneeId]); } catch { throw httpError("The assignee must be an active member of the project (or an Admin)", 422); }
      data.assigneeId = input.assigneeId;
    }
  }
  if (input.locationLink !== undefined) {
    const t = optText(input.locationLink, "Site location link", 1000);
    if (t && !isHttpUrl(t)) throw httpError("Site location link must be a web address starting with http:// or https://", 422);
    data.locationLink = t ?? null;
  }
  return data;
}

// ─── Serialisation ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Expense notes are finance-flavoured free text: only Admin and Team Lead payloads carry them (Staff get the field removed). */
const mayReadExpenseNote = (ctx: AuthContext) => isAdminRole(ctx) || ctx.role === "team_lead";

async function present(tx: AuthTx, cfg: KindConfig, rows: any[], scope: Scope, now: Date, ctx: AuthContext) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [attendees, changes, projects] = await Promise.all([
    (tx as any)[cfg.attendee].findMany({ where: { [cfg.fk]: { in: ids } }, include: { user: { select: { id: true, name: true, avatarInitials: true, avatarColor: true } } } }),
    (tx as any)[cfg.change].findMany({ where: { [cfg.fk]: { in: ids } }, orderBy: { changedAt: "asc" } }),
    tx.project.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.projectId))) } }, select: { id: true, name: true } }),
  ]);
  const pname = new Map(projects.map((p) => [p.id, p.name]));
  const changerIds = Array.from(new Set(changes.map((c: any) => c.changedById)));
  const changers = changerIds.length ? await tx.user.findMany({ where: { id: { in: changerIds as string[] } }, select: { id: true, name: true } }) : [];
  const cname = new Map(changers.map((u) => [u.id, u.name]));
  const seeExpense = mayReadExpenseNote(ctx);
  const typeIds = cfg.model === "siteVisit" ? Array.from(new Set(rows.map((r) => r.visitTypeId).filter(Boolean))) as string[] : [];
  const assigneeIds = cfg.model === "siteVisit" ? Array.from(new Set(rows.map((r) => r.assigneeId).filter(Boolean))) as string[] : [];
  const [types, assignees] = await Promise.all([
    typeIds.length ? tx.siteVisitType.findMany({ where: { id: { in: typeIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    assigneeIds.length ? tx.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const tname = new Map(types.map((t) => [t.id, t.name]));
  const aname = new Map(assignees.map((u) => [u.id, u.name]));
  const mTypeIds = cfg.model === "meeting" ? Array.from(new Set(rows.map((r) => r.meetingTypeId).filter(Boolean))) as string[] : [];
  const organiserIds = cfg.model === "meeting" ? Array.from(new Set(rows.flatMap((r) => [r.organiserId, r.minutesFinalisedById]).filter(Boolean))) as string[] : [];
  const revisionCounts = cfg.model === "meeting"
    ? new Map((await tx.meetingMinutesRevision.groupBy({ by: ["meetingId"], where: { meetingId: { in: ids } }, _count: { _all: true } })).map((g) => [g.meetingId, g._count._all]))
    : new Map<string, number>();
  const [mTypes, organisers] = await Promise.all([
    mTypeIds.length ? tx.meetingType.findMany({ where: { id: { in: mTypeIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    organiserIds.length ? tx.user.findMany({ where: { id: { in: organiserIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const mtname = new Map(mTypes.map((t) => [t.id, t.name]));
  // Step 5: the follow-up this meeting created, and the meeting this one follows up.
  const linkSel = { id: true, code: true, title: true, date: true, time: true, status: true, nextMeetingId: true } as const;
  const nextIds = cfg.model === "meeting" ? rows.map((r) => r.nextMeetingId).filter(Boolean) as string[] : [];
  const [nextRows, prevRows] = cfg.model === "meeting" ? await Promise.all([
    nextIds.length ? tx.meeting.findMany({ where: { id: { in: nextIds } }, select: linkSel }) : Promise.resolve([]),
    tx.meeting.findMany({ where: { nextMeetingId: { in: ids } }, select: linkSel }),
  ]) : [[], []];
  const nextBy = new Map(nextRows.map((m) => [m.id, m]));
  const prevBy = new Map(prevRows.map((m) => [m.nextMeetingId as string, m]));
  const linkOf = (m: { id: string; code: string | null; title: string; date: string; time: string; status: string } | undefined) =>
    m ? { id: m.id, code: m.code, title: m.title, date: m.date, time: m.time, status: m.status } : null;
  const oname = new Map(organisers.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    ...r,
    ...(cfg.model === "siteVisit" ? { visitTypeName: r.visitTypeId ? tname.get(r.visitTypeId) ?? null : null, assigneeName: r.assigneeId ? aname.get(r.assigneeId) ?? null : null } : {}),
    ...(cfg.model === "meeting" ? {
      meetingTypeName: r.meetingTypeId ? mtname.get(r.meetingTypeId) ?? null : null,
      organiserName: r.organiserId ? oname.get(r.organiserId) ?? null : null,
      canCancel: scope.all || scope.leadIds.has(r.projectId) || (canManage(scope, r.projectId) && r.organiserId === ctx.userId),
      // Step 4: finalising / amending final minutes and correcting a held meeting's times: the organiser or an Admin.
      canFinalise: scope.all || (canManage(scope, r.projectId) && r.organiserId === ctx.userId),
      minutesFinalisedByName: r.minutesFinalisedById ? oname.get(r.minutesFinalisedById) ?? null : null,
      minutesRevisionCount: revisionCounts.get(r.id) ?? 0,
      nextMeeting: r.nextMeetingId ? linkOf(nextBy.get(r.nextMeetingId)) : null,
      followUpOf: linkOf(prevBy.get(r.id)),
    } : {}),
    ...(seeExpense ? {} : { expenseNote: undefined }),
    projectName: pname.get(r.projectId) ?? null,
    attendees: attendees.filter((a: any) => a[cfg.fk] === r.id).map((a: any) => ({ userId: a.userId, name: a.user.name, avatarInitials: a.user.avatarInitials, avatarColor: a.user.avatarColor, attended: a.attended })),
    scheduleChanges: changes.filter((c: any) => c[cfg.fk] === r.id).map((c: any) => ({ ...c, changedByName: cname.get(c.changedById) ?? null })),
    overdue: r.status === "scheduled" && r.startsAt.getTime() < now.getTime(),
    canManage: canManage(scope, r.projectId),
  }));
}

async function logActivity(tx: AuthTx, ctx: AuthContext, cfg: KindConfig, projectId: string, entityId: string, action: string, description: string, metadata: Record<string, unknown> = {}) {
  await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: cfg.entity, entityId, action, description, metadata: metadata as any } });
}

async function lockRow(tx: AuthTx, cfg: KindConfig, id: string) {
  await tx.$queryRawUnsafe(`SELECT "id" FROM "${cfg.table}" WHERE "id" = $1 FOR UPDATE`, id);
}
async function loadRow(tx: AuthTx, ctx: AuthContext, cfg: KindConfig, id: string, scope: Scope) {
  const row = await d(tx, cfg).findFirst({ where: { id, firmId: ctx.firmId } });
  if (!row || !canView(scope, row.projectId)) throw httpError(`${cfg.label} not found`, 404);
  return row;
}
function assertManage(scope: Scope, projectId: string) {
  if (!canManage(scope, projectId)) throw httpError("Forbidden: you cannot change this record", 403);
}
function assertScheduled(cfg: KindConfig, row: any, what: string) {
  if (row.status !== "scheduled") throw httpError(`Only a scheduled ${cfg.label.toLowerCase()} can be ${what} (this one is ${row.status})`, 409, "NOT_SCHEDULED");
}

// ─── The service factory ─────────────────────────────────────────────────────────────────────────────────────────────
export function makeEventService(kind: EventKind) {
  const cfg = CONFIG[kind];

  /** List, optionally for one project / status / date range. Staff and Team Leads only get their own scope. */
  async function list(ctx: AuthContext, opts: { projectId?: string; status?: string; from?: string; to?: string } = {}) {
    return withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      if (opts.projectId && !canView(scope, opts.projectId)) throw httpError("Project not found", 404);
      if (opts.status && !["scheduled", "held", "cancelled"].includes(opts.status)) throw httpError("Invalid status", 422);
      const where: any = { firmId: ctx.firmId };
      if (opts.projectId) where.projectId = opts.projectId;
      else if (!scope.all) where.projectId = { in: Array.from(scope.viewIds) };
      if (opts.status) where.status = opts.status;
      if (opts.from || opts.to) where.date = { ...(opts.from ? { gte: validDate(opts.from, "from") } : {}), ...(opts.to ? { lte: validDate(opts.to, "to") } : {}) };
      const rows = await d(tx, cfg).findMany({ where, orderBy: [{ date: "asc" }, { time: "asc" }], take: 1000 });
      return present(tx, cfg, rows, scope, new Date(), ctx);
    });
  }

  async function get(ctx: AuthContext, id: string) {
    return withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      const row = await loadRow(tx, ctx, cfg, id, scope);
      return (await present(tx, cfg, [row], scope, new Date(), ctx))[0];
    });
  }

  async function create(ctx: AuthContext, projectId: string, input: Record<string, any>) {
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      assertManage(scope, projectId);
      const project = await loadProject(tx, ctx, projectId);
      if (project.status === "cancelled") throw httpError(`Cannot schedule a ${cfg.label.toLowerCase()} on a cancelled project`, 409, "PROJECT_CANCELLED");
      const title = typeof input[cfg.titleField] === "string" ? input[cfg.titleField].trim() : "";
      if (!title) throw httpError(`${cfg.titleField === "title" ? "Title" : "Purpose"} is required`, 422);
      const date = validDate(input.date), time = validTime(input.time);
      const duration = validDuration(input.durationMinutes, cfg.defaultDuration);
      const tz = await firmTimezone(tx, ctx.firmId);
      const attendeeIds = idList(input.attendeeIds) ?? [];
      await assertAttendees(tx, ctx, project, attendeeIds);
      const data: any = {
        firmId: ctx.firmId, projectId, [cfg.titleField]: title, date, time, startsAt: localTimeToUtc(date, time, tz), durationMinutes: duration,
        location: optText(input.location, "Location", 500) ?? null, clientAttending: input.clientAttending === true,
        agenda: optText(input.agenda, "Agenda") ?? null, createdById: ctx.userId,
      };
      if (kind === "meeting") {
        if (!MEETING_MODES.includes(input.mode)) throw httpError("Invalid meeting mode", 422);
        data.mode = input.mode;
        data.meetingLink = linkText(input.meetingLink) ?? null;
        Object.assign(data, await meetingExtras(tx, ctx, project, input));
        if (!data.organiserId) data.organiserId = ctx.userId;
        data.code = await allocateMeetingCodeTx(tx, ctx.firmId);
      } else {
        Object.assign(data, await siteVisitExtras(tx, ctx, project, input));
        data.code = await allocateSiteVisitCodeTx(tx, ctx.firmId);
      }
      const row = await d(tx, cfg).create({ data });
      if (attendeeIds.length) await (tx as any)[cfg.attendee].createMany({ data: attendeeIds.map((userId) => ({ [cfg.fk]: row.id, userId })) });
      await logActivity(tx, ctx, cfg, projectId, row.id, "scheduled", `${cfg.label} scheduled: ${title} on ${date} ${time}`, { date, time, attendees: attendeeIds.length });
      const scopeNow = await scopeOf(tx, ctx, kind);
      return (await present(tx, cfg, [row], scopeNow, new Date(), ctx))[0];
    }));
  }

  /** Edit the details of a SCHEDULED record (date / time / duration go through reschedule so the history is kept). */
  async function update(ctx: AuthContext, id: string, input: Record<string, any>) {
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      let row = await loadRow(tx, ctx, cfg, id, scope);
      assertManage(scope, row.projectId);
      await lockRow(tx, cfg, id);
      row = await loadRow(tx, ctx, cfg, id, scope);
      assertScheduled(cfg, row, "edited");
      if (input.date !== undefined || input.time !== undefined || input.durationMinutes !== undefined) throw httpError("Use reschedule to change the date, time or duration", 422);
      const data: any = {};
      if (input[cfg.titleField] !== undefined) {
        const t = typeof input[cfg.titleField] === "string" ? input[cfg.titleField].trim() : "";
        if (!t) throw httpError(`${cfg.titleField === "title" ? "Title" : "Purpose"} cannot be empty`, 422);
        data[cfg.titleField] = t;
      }
      for (const [k, label, max] of [["location", "Location", 500], ["agenda", "Agenda", 4000]] as const) { const v = optText(input[k], label, max); if (v !== undefined) data[k] = v; }
      if (input.clientAttending !== undefined) data.clientAttending = input.clientAttending === true;
      if (kind === "meeting") {
        if (input.mode !== undefined) { if (!MEETING_MODES.includes(input.mode)) throw httpError("Invalid meeting mode", 422); data.mode = input.mode; }
        const l = linkText(input.meetingLink); if (l !== undefined) data.meetingLink = l;
        Object.assign(data, await meetingExtras(tx, ctx, await loadProject(tx, ctx, row.projectId), input, row));
      } else {
        Object.assign(data, await siteVisitExtras(tx, ctx, await loadProject(tx, ctx, row.projectId), input, row));
      }
      const attendeeIds = idList(input.attendeeIds);
      if (attendeeIds) {
        await assertAttendees(tx, ctx, await loadProject(tx, ctx, row.projectId), attendeeIds);
        const current = (await (tx as any)[cfg.attendee].findMany({ where: { [cfg.fk]: id }, select: { userId: true } })).map((a: any) => a.userId as string);
        const remove = current.filter((u: string) => !attendeeIds.includes(u));
        const add = attendeeIds.filter((u) => !current.includes(u));
        if (remove.length) await (tx as any)[cfg.attendee].deleteMany({ where: { [cfg.fk]: id, userId: { in: remove } } });
        if (add.length) await (tx as any)[cfg.attendee].createMany({ data: add.map((userId) => ({ [cfg.fk]: id, userId })) });
      }
      const updated = Object.keys(data).length ? await d(tx, cfg).update({ where: { id }, data }) : row;
      await logActivity(tx, ctx, cfg, row.projectId, id, "updated", `${cfg.label} updated: ${updated[cfg.titleField]}`, { fields: Object.keys(data), attendeesChanged: !!attendeeIds });
      return (await present(tx, cfg, [updated], scope, new Date(), ctx))[0];
    }));
  }

  /** Move a scheduled record to a new date / time / duration; the old values and who changed them are kept as history. */
  async function reschedule(ctx: AuthContext, id: string, input: Record<string, any>) {
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      let row = await loadRow(tx, ctx, cfg, id, scope);
      assertManage(scope, row.projectId);
      await lockRow(tx, cfg, id);
      row = await loadRow(tx, ctx, cfg, id, scope);
      assertScheduled(cfg, row, "rescheduled");
      const date = validDate(input.date), time = validTime(input.time);
      const duration = validDuration(input.durationMinutes, row.durationMinutes);
      if (date === row.date && time === row.time && duration === row.durationMinutes) throw httpError("The new date, time and duration are the same as the current ones", 422);
      const reason = optText(input.reason, "Reason", 1000) ?? null;
      const tz = await firmTimezone(tx, ctx.firmId);
      await (tx as any)[cfg.change].create({ data: { firmId: ctx.firmId, [cfg.fk]: id, fromDate: row.date, fromTime: row.time, fromDuration: row.durationMinutes, toDate: date, toTime: time, toDuration: duration, reason, changedById: ctx.userId } });
      const updated = await d(tx, cfg).update({ where: { id }, data: { date, time, durationMinutes: duration, startsAt: localTimeToUtc(date, time, tz) } });
      await logActivity(tx, ctx, cfg, row.projectId, id, "rescheduled", `${cfg.label} rescheduled from ${row.date} ${row.time} to ${date} ${time}`, { from: { date: row.date, time: row.time, durationMinutes: row.durationMinutes }, to: { date, time, durationMinutes: duration }, reason });
      return (await present(tx, cfg, [updated], scope, new Date(), ctx))[0];
    }));
  }

  /** Cancel a scheduled record with a reason; it stays visible as cancelled. */
  async function cancel(ctx: AuthContext, id: string, input: Record<string, any>) {
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      let row = await loadRow(tx, ctx, cfg, id, scope);
      assertManage(scope, row.projectId);
      // Meetings: anyone on the project may schedule and edit, but only the organiser, the project's Team Lead or an Admin cancels.
      if (kind === "meeting" && !scope.all && !scope.leadIds.has(row.projectId) && row.organiserId !== ctx.userId) {
        throw httpError("Only the organiser, the project's Team Lead or an Admin can cancel this meeting", 403);
      }
      const reason = reasonText(input.reason);
      await lockRow(tx, cfg, id);
      row = await loadRow(tx, ctx, cfg, id, scope);
      assertScheduled(cfg, row, "cancelled");
      const updated = await d(tx, cfg).update({ where: { id }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: reason } });
      await logActivity(tx, ctx, cfg, row.projectId, id, "cancelled", `${cfg.label} cancelled: ${row[cfg.titleField]}`, { reason });
      return (await present(tx, cfg, [updated], scope, new Date(), ctx))[0];
    }));
  }

  /** Mark a scheduled record held. The organiser confirms who attended (default: everyone invited). Not allowed before its date. */
  async function markHeld(ctx: AuthContext, id: string, input: Record<string, any>) {
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      let row = await loadRow(tx, ctx, cfg, id, scope);
      assertManage(scope, row.projectId);
      await lockRow(tx, cfg, id);
      row = await loadRow(tx, ctx, cfg, id, scope);
      assertScheduled(cfg, row, "marked as held");
      const tz = await firmTimezone(tx, ctx.firmId);
      if (row.date > getTodayInTimezone(tz)) throw httpError(`A ${cfg.label.toLowerCase()} dated in the future cannot be marked as held yet`, 409, "NOT_YET");
      const invited = (await (tx as any)[cfg.attendee].findMany({ where: { [cfg.fk]: id }, select: { userId: true } })).map((a: any) => a.userId as string);
      const attended = idList(input.attendedUserIds) ?? invited;
      if (attended.some((u: string) => !invited.includes(u))) throw httpError("attendedUserIds must be among the invited people", 422);
      const notes = optText(input[cfg.notesField], cfg.notesField === "outcome" ? "Outcome" : "Observations");
      // attendees first (they lock once the record is no longer scheduled)
      for (const userId of invited) await (tx as any)[cfg.attendee].update({ where: { [`${cfg.fk}_userId`]: { [cfg.fk]: id, userId } }, data: { attended: attended.includes(userId) } });
      const updated = await d(tx, cfg).update({ where: { id }, data: { status: "held", heldAt: new Date(), heldById: ctx.userId, ...(notes !== undefined ? { [cfg.notesField]: notes } : {}) } });
      await logActivity(tx, ctx, cfg, row.projectId, id, "held", `${cfg.label} held: ${row[cfg.titleField]}`, { attended: attended.length, invited: invited.length });
      return (await present(tx, cfg, [updated], scope, new Date(), ctx))[0];
    }));
  }

  /** Amend the free-text notes of a HELD record (the only thing that may change after it was held). */
  async function amendNotes(ctx: AuthContext, id: string, input: Record<string, any>) {
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      const row = await loadRow(tx, ctx, cfg, id, scope);
      assertManage(scope, row.projectId);
      if (row.status !== "held") throw httpError("Only the notes of a held record can be amended", 409, "NOT_HELD");
      const data: any = {};
      const n = optText(input[cfg.notesField], cfg.notesField); if (n !== undefined) data[cfg.notesField] = n;
      if (kind === "meeting" && n !== undefined && row.minutesStatus === "final" && n !== row.outcome) {
        throw httpError("These minutes are final: amend them in the Minutes section (the change is kept in the history)", 409, "MINUTES_FINAL");
      }
      if (kind === "meeting") { const x = optText(input.expenseNote, "Expense note", 1000); if (x !== undefined) data.expenseNote = x; }
      if (!Object.keys(data).length) throw httpError("Nothing to amend", 422);
      const updated = await d(tx, cfg).update({ where: { id }, data });
      await logActivity(tx, ctx, cfg, row.projectId, id, "notes_amended", `${cfg.label} notes amended: ${row[cfg.titleField]}`, { fields: Object.keys(data) });
      return (await present(tx, cfg, [updated], scope, new Date(), ctx))[0];
    }));
  }

  /** Permanent delete. Admin only. Cancelled records, or a scheduled one that was never rescheduled and has no reports; never a held one. */
  async function remove(ctx: AuthContext, id: string) {
    if (!isAdminRole(ctx)) throw httpError("Forbidden: only an Admin can permanently delete a record (cancel it instead)", 403);
    return guarded(() => withAuthTx(ctx, async (tx) => {
      const scope = await scopeOf(tx, ctx, kind);
      let row = await loadRow(tx, ctx, cfg, id, scope);
      await lockRow(tx, cfg, id);
      row = await loadRow(tx, ctx, cfg, id, scope);
      if (row.status === "held") throw httpError(`A held ${cfg.label.toLowerCase()} is permanent history and cannot be deleted`, 409, "HELD_IS_HISTORY");
      if (kind === "siteVisit" && (await tx.siteReport.count({ where: { siteVisitId: id } })) > 0) throw httpError("This site visit has site reports linked to it and cannot be deleted", 409, "HAS_REPORTS");
      if (row.status === "scheduled" && (await (tx as any)[cfg.change].count({ where: { [cfg.fk]: id } })) > 0) {
        throw httpError(`This ${cfg.label.toLowerCase()} was rescheduled, so it has history: cancel it instead of deleting it`, 409, "HAS_HISTORY");
      }
      const snapshot = { ...row, attendees: (await (tx as any)[cfg.attendee].findMany({ where: { [cfg.fk]: id }, select: { userId: true, attended: true } })) };
      await d(tx, cfg).delete({ where: { id } });
      await logActivity(tx, ctx, cfg, row.projectId, id, "deleted", `${cfg.label} permanently deleted: ${row[cfg.titleField]} (${row.status})`, { snapshot: JSON.parse(JSON.stringify(snapshot)) });
      return { success: true, id };
    }));
  }

  return { list, get, create, update, reschedule, cancel, markHeld, amendNotes, remove };
}

// ─── Counts (held and scheduled separately; cancelled shown apart; overdue is part of scheduled) ─────────────────────
export interface EventCounts { held: number; scheduled: number; overdue: number; cancelled: number }
const zero = (): EventCounts => ({ held: 0, scheduled: 0, overdue: 0, cancelled: 0 });

/**
 * Counts for one project (or every project in scope when projectId is omitted). Allowed for Admin, Team Lead, Staff (their projects)
 * and Accounts (counts only). A kind whose feature flag is off is reported as null ("show nothing").
 */
export async function getEventCounts(ctx: AuthContext, projectId?: string) {
  return withAuthTx(ctx, async (tx) => {
    let ids: string[] | null = null;
    // The project must exist in the caller's firm for EVERY role (an Admin of another firm gets 404, not zeros).
    if (projectId && !(await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId }, select: { id: true } }))) throw httpError("Project not found", 404);
    if (ctx.role !== "accounts") {
      const scope = await scopeOf(tx, ctx);
      if (projectId && !canView(scope, projectId)) throw httpError("Project not found", 404);
      if (!projectId && !scope.all) ids = Array.from(scope.viewIds);
    }
    const features = await enabledFeatures(tx, ctx.firmId);
    const now = new Date();
    const where: any = { firmId: ctx.firmId, ...(projectId ? { projectId } : ids ? { projectId: { in: ids } } : {}) };
    const out: { meetings: EventCounts | null; siteVisits: EventCounts | null; siteReports: number | null } = { meetings: null, siteVisits: null, siteReports: null };
    for (const [key, cfg] of [["meetings", CONFIG.meeting], ["siteVisits", CONFIG.siteVisit]] as const) {
      if (!features.includes(cfg.feature)) continue;
      const grouped = await d(tx, cfg).groupBy({ by: ["status"], where, _count: { _all: true } });
      const c = zero();
      for (const g of grouped) (c as any)[g.status] = g._count._all;
      c.overdue = await d(tx, cfg).count({ where: { ...where, status: "scheduled", startsAt: { lt: now } } });
      out[key] = c;
    }
    if (features.includes("SITE_REPORTS")) out.siteReports = await tx.siteReport.count({ where });
    return out;
  });
}

// ─── Project hooks ───────────────────────────────────────────────────────────────────────────────────────────────────
/** Cancelling a project cancels every still-scheduled meeting and site visit of it (so scheduled counts do not linger). */
export async function cancelScheduledEventsForProjectTx(tx: AuthTx, ctx: AuthContext, projectId: string, projectReason: string) {
  const reason = `Project cancelled: ${projectReason.trim()}`;
  const out = { meetings: 0, siteVisits: 0 };
  for (const [key, cfg] of [["meetings", CONFIG.meeting], ["siteVisits", CONFIG.siteVisit]] as const) {
    const res = await d(tx, cfg).updateMany({ where: { firmId: ctx.firmId, projectId, status: "scheduled" }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: reason } });
    out[key] = res.count;
  }
  if (out.meetings + out.siteVisits > 0) {
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "project", entityId: projectId, action: "events_cancelled", description: `Project cancelled: ${out.meetings} scheduled meeting(s) and ${out.siteVisits} site visit(s) cancelled`, metadata: out as any } });
  }
  return out;
}

/** True when the project still owns meetings, site visits or site reports (blocks a hard delete; cancel the project instead). */
export async function projectHasEventRecordsTx(tx: AuthTx, projectId: string): Promise<boolean> {
  const [m, v, r, i] = await Promise.all([tx.meeting.count({ where: { projectId } }), tx.siteVisit.count({ where: { projectId } }), tx.siteReport.count({ where: { projectId } }), tx.siteIssue.count({ where: { projectId } })]);
  return m + v + r + i > 0;
}

// ─── Meeting helpers for the step 4 services (minutes, timer, attendance) ────────────────────────────────────────────
/** Loads a meeting the caller can see (row locked when `lock`), with what they may do to it. */
export async function meetingContextTx(tx: AuthTx, ctx: AuthContext, id: string, lock = false) {
  const scope = await scopeOf(tx, ctx, "meeting");
  let row = await loadRow(tx, ctx, CONFIG.meeting, id, scope);
  if (lock) { await lockRow(tx, CONFIG.meeting, id); row = await loadRow(tx, ctx, CONFIG.meeting, id, scope); }
  const manage = canManage(scope, row.projectId);
  return { row, scope, canManage: manage, isAdmin: scope.all, isOrganiser: manage && row.organiserId === ctx.userId };
}
/** The API shape of meetings (same as GET /meetings). */
export async function presentMeetingsTx(tx: AuthTx, ctx: AuthContext, rows: object[], scope: Scope) {
  return present(tx, CONFIG.meeting, rows, scope, new Date(), ctx);
}
export async function logMeetingActivityTx(tx: AuthTx, ctx: AuthContext, projectId: string, id: string, action: string, description: string, metadata: Record<string, unknown> = {}) {
  return logActivity(tx, ctx, CONFIG.meeting, projectId, id, action, description, metadata);
}
export async function firmTodayTx(tx: AuthTx, firmId: string) { return getTodayInTimezone(await firmTimezone(tx, firmId)); }
