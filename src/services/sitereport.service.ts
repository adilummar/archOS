/**
 * Site reports: what happened on site on a given day. A SEPARATE record from a site visit; it may optionally link to a visit of the
 * same project. Admin / Team Lead (own projects) can do everything; Staff can create reports on projects they belong to and edit or
 * delete only their OWN; staff can view the reports of their projects. Accounts: counts only (see getEventCounts).
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { httpError } from "./event.service";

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
        : (await tx.project.findMany({ where: { firmId: ctx.firmId, OR: [{ teamLeadId: ctx.userId }, { staffMembers: { some: { userId: ctx.userId } } }] }, select: { id: true } })).map((r) => r.id);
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
      },
    });
    await log(tx, ctx, projectId, row.id, "created", `Site report added for ${date}`, { siteVisitId: row.siteVisitId });
    return (await withAuthor(tx, [row], ctx))[0];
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
    if (!Object.keys(data).length) throw httpError("Nothing to update", 422);
    const updated = await tx.siteReport.update({ where: { id }, data });
    await log(tx, ctx, row.projectId, id, "updated", `Site report updated (${row.date})`, { fields: Object.keys(data) });
    return (await withAuthor(tx, [updated], ctx))[0];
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
