/**
 * Site issues: problems found on site, optionally raised on a visit, re-checked on later visits, then resolved.
 * Access (owner decision B3, 2026-12-09): everyone who can see the project's site visits can do everything here: Admin (all
 * projects), Team Lead (projects they lead or belong to), Staff (projects they belong to). Accounts: no access.
 * A re-check is a tick of "looked at on this visit" (scheduled or held visits only). Resolving needs no note; reopening clears it.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { translateWorkSessionDbError } from "@/lib/work-session-coordinator";
import { httpError } from "./event.service";
import type { SiteIssue } from "@prisma/client";

type Input = Record<string, unknown>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRIORITIES = ["low", "medium", "high"] as const;
const isAdmin = (ctx: AuthContext) => ctx.role === "admin" || ctx.role === "super_admin";
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e: unknown) { throw translateWorkSessionDbError(e as Error); }
}

export interface SiteIssueRecord {
  id: string; projectId: string; title: string; description: string | null; priority: "low" | "medium" | "high"; status: "open" | "resolved";
  raisedOnVisitId: string | null; raisedOnVisitTitle: string | null; assigneeId: string | null; assigneeName: string | null; dueDate: string | null;
  raisedById: string; raisedByName: string | null; createdAt: string;
  resolvedAt: string | null; resolvedById: string | null; resolvedByName: string | null; resolutionNote: string | null;
  checks: Array<{ siteVisitId: string; checkedById: string; checkedByName: string | null; checkedAt: string }>;
}

async function projectFor(tx: AuthTx, ctx: AuthContext, projectId: string) {
  const p = await tx.project.findFirst({
    where: { id: projectId, firmId: ctx.firmId },
    select: { id: true, status: true, teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } },
  });
  if (!p) throw httpError("Project not found", 404);
  if (isAdmin(ctx)) return p;
  if (ctx.role !== "team_lead" && ctx.role !== "staff") throw httpError("Forbidden", 403);
  const member = p.staffMembers.some((m) => m.userId === ctx.userId);
  if (!(member || (ctx.role === "team_lead" && p.teamLeadId === ctx.userId))) throw httpError("Project not found", 404);
  return p;
}
const writable = (p: { status: string }) => { if (p.status === "cancelled") throw httpError("This project is cancelled: its site issues are read-only", 409, "PROJECT_CANCELLED"); };

function optText(v: unknown, label: string, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw httpError(`${label} must be text`, 422);
  const t = v.trim();
  if (t.length > max) throw httpError(`${label} is too long`, 422);
  return t === "" ? null : t;
}
function fields(input: Input, p: { teamLeadId: string | null; staffMembers: { userId: string }[] }, adminIds: Set<string>) {
  const data: Record<string, unknown> = {};
  if (input.title !== undefined) {
    const t = typeof input.title === "string" ? input.title.trim() : "";
    if (!t || t.length > 200) throw httpError("An issue needs a short description (1 to 200 characters)", 422);
    data.title = t;
  }
  const d = optText(input.description, "Details", 4000); if (d !== undefined) data.description = d;
  if (input.priority !== undefined) { if (!(PRIORITIES as readonly unknown[]).includes(input.priority)) throw httpError("Priority must be low, medium or high", 422); data.priority = input.priority; }
  if (input.dueDate !== undefined) {
    if (input.dueDate === null || input.dueDate === "") data.dueDate = null;
    else if (typeof input.dueDate !== "string" || !DATE_RE.test(input.dueDate)) throw httpError("Invalid due date (expected YYYY-MM-DD)", 422);
    else data.dueDate = input.dueDate;
  }
  if (input.assigneeId !== undefined) {
    if (input.assigneeId === null || input.assigneeId === "") data.assigneeId = null;
    else {
      const ok = input.assigneeId === p.teamLeadId || p.staffMembers.some((m) => m.userId === input.assigneeId) || adminIds.has(String(input.assigneeId));
      if (!ok) throw httpError("The issue can only be assigned to an active member of the project (or an Admin)", 422);
      data.assigneeId = input.assigneeId;
    }
  }
  return data;
}
async function adminIdsOf(tx: AuthTx, ctx: AuthContext, ids: unknown[]): Promise<Set<string>> {
  const s = ids.filter((x): x is string => typeof x === "string" && !!x);
  if (!s.length) return new Set();
  return new Set((await tx.user.findMany({ where: { id: { in: s }, firmId: ctx.firmId, role: "admin", status: "active" }, select: { id: true } })).map((u) => u.id));
}

async function present(tx: AuthTx, ctx: AuthContext, rows: SiteIssue[]): Promise<SiteIssueRecord[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const checks = await tx.siteIssueCheck.findMany({ where: { issueId: { in: ids } }, orderBy: { checkedAt: "asc" } });
  const userIds = new Set<string>();
  for (const r of rows) for (const u of [r.assigneeId, r.raisedById, r.resolvedById]) if (u) userIds.add(u);
  for (const c of checks) userIds.add(c.checkedById);
  const visitIds = Array.from(new Set(rows.map((r) => r.raisedOnVisitId).filter(Boolean))) as string[];
  const [users, visits] = await Promise.all([
    tx.user.findMany({ where: { id: { in: Array.from(userIds) }, firmId: ctx.firmId }, select: { id: true, name: true } }),
    visitIds.length ? tx.siteVisit.findMany({ where: { id: { in: visitIds } }, select: { id: true, purpose: true } }) : Promise.resolve([]),
  ]);
  const un = new Map(users.map((u) => [u.id, u.name]));
  const vn = new Map(visits.map((v) => [v.id, v.purpose]));
  return rows.map((r) => ({
    id: r.id, projectId: r.projectId, title: r.title, description: r.description, priority: r.priority as SiteIssueRecord["priority"], status: r.status as SiteIssueRecord["status"],
    raisedOnVisitId: r.raisedOnVisitId, raisedOnVisitTitle: r.raisedOnVisitId ? vn.get(r.raisedOnVisitId) ?? null : null,
    assigneeId: r.assigneeId, assigneeName: r.assigneeId ? un.get(r.assigneeId) ?? null : null, dueDate: r.dueDate,
    raisedById: r.raisedById, raisedByName: un.get(r.raisedById) ?? null, createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null, resolvedById: r.resolvedById, resolvedByName: r.resolvedById ? un.get(r.resolvedById) ?? null : null,
    resolutionNote: r.resolutionNote,
    checks: checks.filter((c) => c.issueId === r.id).map((c) => ({ siteVisitId: c.siteVisitId, checkedById: c.checkedById, checkedByName: un.get(c.checkedById) ?? null, checkedAt: c.checkedAt.toISOString() })),
  }));
}
function log(tx: AuthTx, ctx: AuthContext, projectId: string, id: string, action: string, description: string, metadata: Record<string, unknown> = {}) {
  return tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId, entity: "site_issue", entityId: id, action, description, metadata: JSON.parse(JSON.stringify(metadata)) } });
}
async function loadIssue(tx: AuthTx, ctx: AuthContext, id: string) {
  const row = await tx.siteIssue.findFirst({ where: { id, firmId: ctx.firmId } });
  if (!row) throw httpError("Site issue not found", 404);
  const p = await projectFor(tx, ctx, row.projectId).catch((e: { statusCode?: number }) => { if (e.statusCode === 404) throw httpError("Site issue not found", 404); throw e; });
  return { row, p };
}

export async function listSiteIssues(ctx: AuthContext, projectId: string) {
  return withAuthTx(ctx, async (tx) => {
    await projectFor(tx, ctx, projectId);
    const rows = await tx.siteIssue.findMany({ where: { firmId: ctx.firmId, projectId }, orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 1000 });
    return present(tx, ctx, rows);
  });
}

export async function raiseSiteIssue(ctx: AuthContext, projectId: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const p = await projectFor(tx, ctx, projectId);
    writable(p);
    const data = fields({ priority: "medium", ...input }, p, await adminIdsOf(tx, ctx, [input.assigneeId]));
    if (!data.title) throw httpError("An issue needs a short description (1 to 200 characters)", 422);
    let raisedOnVisitId: string | null = null;
    if (input.raisedOnVisitId) {
      const v = await tx.siteVisit.findFirst({ where: { id: String(input.raisedOnVisitId), firmId: ctx.firmId, projectId }, select: { id: true } });
      if (!v) throw httpError("The visit must belong to the same project", 422);
      raisedOnVisitId = v.id;
    }
    const row = await tx.siteIssue.create({ data: { ...(data as { title: string }), firmId: ctx.firmId, projectId, raisedOnVisitId, raisedById: ctx.userId } });
    await log(tx, ctx, projectId, row.id, "raised", `Site issue raised: ${row.title}`, { priority: row.priority, raisedOnVisitId });
    return (await present(tx, ctx, [row]))[0];
  }));
}

export async function updateSiteIssue(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadIssue(tx, ctx, id);
    writable(p);
    const data = fields(input, p, await adminIdsOf(tx, ctx, [input.assigneeId]));
    if (!Object.keys(data).length) throw httpError("Nothing to update", 422);
    const updated = await tx.siteIssue.update({ where: { id }, data });
    await log(tx, ctx, row.projectId, id, "updated", `Site issue updated: ${updated.title}`, { fields: Object.keys(data) });
    return (await present(tx, ctx, [updated]))[0];
  }));
}

export async function resolveSiteIssue(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadIssue(tx, ctx, id);
    writable(p);
    if (row.status === "resolved") throw httpError("This issue is already resolved", 409, "ALREADY_RESOLVED");
    const note = optText(input.note, "Resolution note", 2000) ?? null;
    const updated = await tx.siteIssue.update({ where: { id }, data: { status: "resolved", resolvedAt: new Date(), resolvedById: ctx.userId, resolutionNote: note } });
    await log(tx, ctx, row.projectId, id, "resolved", `Site issue resolved: ${row.title}`, { note });
    return (await present(tx, ctx, [updated]))[0];
  }));
}

export async function reopenSiteIssue(ctx: AuthContext, id: string) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadIssue(tx, ctx, id);
    writable(p);
    if (row.status !== "resolved") throw httpError("This issue is already open", 409, "ALREADY_OPEN");
    const updated = await tx.siteIssue.update({ where: { id }, data: { status: "open", resolvedAt: null, resolvedById: null, resolutionNote: null } });
    await log(tx, ctx, row.projectId, id, "reopened", `Site issue reopened: ${row.title}`, { previouslyResolvedAt: row.resolvedAt, previousNote: row.resolutionNote });
    return (await present(tx, ctx, [updated]))[0];
  }));
}

/** Tick (checked = true) or untick an issue as re-checked on a visit of the same project (scheduled or held only). */
export async function setIssueCheck(ctx: AuthContext, id: string, input: Input) {
  return guarded(() => withAuthTx(ctx, async (tx) => {
    const { row, p } = await loadIssue(tx, ctx, id);
    writable(p);
    const visitId = typeof input.siteVisitId === "string" ? input.siteVisitId : "";
    const v = visitId ? await tx.siteVisit.findFirst({ where: { id: visitId, firmId: ctx.firmId, projectId: row.projectId }, select: { id: true, status: true, purpose: true } }) : null;
    if (!v) throw httpError("The visit must belong to the issue's project", 422);
    if (v.status === "cancelled") throw httpError("An issue cannot be re-checked on a cancelled visit", 409, "VISIT_CANCELLED");
    const key = { issueId_siteVisitId: { issueId: id, siteVisitId: v.id } };
    if (input.checked === false) {
      await tx.siteIssueCheck.deleteMany({ where: { issueId: id, siteVisitId: v.id } });
      await log(tx, ctx, row.projectId, id, "recheck_removed", `Re-check removed: ${row.title} (${v.purpose})`, { siteVisitId: v.id });
    } else if (!(await tx.siteIssueCheck.findUnique({ where: key }))) {
      await tx.siteIssueCheck.create({ data: { issueId: id, siteVisitId: v.id, firmId: ctx.firmId, checkedById: ctx.userId } });
      await log(tx, ctx, row.projectId, id, "rechecked", `Site issue re-checked: ${row.title} (${v.purpose})`, { siteVisitId: v.id });
    }
    return (await present(tx, ctx, [await tx.siteIssue.findUniqueOrThrow({ where: { id } })]))[0];
  }));
}
