/**
 * Expenses, consultant payments, fixed costs and project profit (docs/FIRM_BUSINESS_PLAN.md step 5, migration 20261230, owner decisions
 * 2026-12-16). Everybody enters their own expenses and sees only their own; Admin and Accounts see all, approve (never their own; an Admin's
 * own are approved when entered) and mark them paid back. An approved expense is locked by the database. One to be charged to the client
 * goes on an invoice of its project (invoice.service). Consultant payments and fixed costs: Admin and Accounts. Staff cost and project
 * profit: Admin only. Amounts never go into the activity log.
 */
import type { AuthContext } from "./auth.service";
import type { Prisma } from "@prisma/client";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { firmOf, n } from "./invoice.service";
import { creditedSeconds, staleOpenSessionIds } from "./work-time.service";
import {
  approvedOnEntry, canManageExpenses, canSeeProfit, parseConsultantPayment, parseExpense, parseFirmCost, parseMonth, parsePaidBack, parseReview,
  profitOf, staffCosts, sumMoney, type ExpenseCategory, type ExpenseStatus, type FixedCostCategory, type Profit, type StaffCost,
} from "@/lib/expenses";

export interface ExpenseRow {
  id: string; userId: string; userName: string; projectId: string | null; projectName: string | null; category: ExpenseCategory; spentOn: string;
  amount: number; note: string; chargeToClient: boolean; reimburse: boolean; status: ExpenseStatus; rejectReason: string;
  reviewedBy: string | null; paidBack: { on: string; by: string; note: string } | null;
  /** On an issued invoice ("billed") or a draft; cancelled invoices do not count. */
  invoice: { id: string; number: string | null; status: "draft" | "issued" } | null;
  canEdit: boolean; canReview: boolean; canPayBack: boolean;
}
export interface ExpenseList {
  today: string; canManage: boolean; mine: ExpenseRow[];
  /** Admin and Accounts only. */
  toApprove?: ExpenseRow[]; toPayBack?: ExpenseRow[]; all?: ExpenseRow[];
  /** Projects the caller may put an expense on. */
  projects: Array<{ id: string; name: string }>;
}
export interface ProjectCosts {
  today: string; canSeeProfit: boolean;
  expenses: ExpenseRow[]; expensesApproved: number; expensesWaiting: number;
  consultants: Array<{ id: string; payee: string; contractorId: string | null; paidOn: string; amount: number; note: string; by: string }>;
  consultantTotal: number;
  contractors: Array<{ id: string; name: string; discipline: string }>;
  /** Admin only. */
  profit?: {
    fee: number | null; billed: number; received: number; staff: StaffCost[]; staffCost: number; noRate: string[];
    onBilled: Profit; onFee: Profit | null;
  };
}
export interface FirmMonth {
  month: string; today: string;
  costs: Array<{ id: string; category: FixedCostCategory; amount: number; note: string; by: string }>;
  billed: number; received: number; expenses: number; consultants: number; fixed: number; net: number;
}

function requireManage(ctx: AuthContext, what = "do this") {
  if (!canManageExpenses(ctx.role)) throw httpError(`Only an Admin or Accounts can ${what}`, 403);
}

const expenseSelect = {
  id: true, userId: true, projectId: true, category: true, spentOn: true, amount: true, note: true, chargeToClient: true, reimburse: true, status: true,
  rejectReason: true, paidBackOn: true, paidBackNote: true, updatedAt: true,
  user: { select: { name: true } }, project: { select: { name: true } }, reviewedBy: { select: { name: true } }, paidBackBy: { select: { name: true } },
  invoiceLines: { where: { invoice: { status: { not: "cancelled" } } }, take: 1, select: { invoice: { select: { id: true, number: true, status: true } } } },
} satisfies Prisma.ExpenseSelect;
type ExpenseRecord = Prisma.ExpenseGetPayload<{ select: typeof expenseSelect }>;

function rowOf(ctx: AuthContext, e: ExpenseRecord): ExpenseRow {
  const mine = e.userId === ctx.userId;
  const manage = canManageExpenses(ctx.role);
  const inv = e.invoiceLines[0]?.invoice ?? null;
  return {
    id: e.id, userId: e.userId, userName: e.user.name, projectId: e.projectId, projectName: e.project?.name ?? null, category: e.category as ExpenseCategory,
    spentOn: e.spentOn, amount: n(e.amount), note: e.note, chargeToClient: e.chargeToClient, reimburse: e.reimburse, status: e.status as ExpenseStatus,
    rejectReason: e.rejectReason, reviewedBy: e.reviewedBy?.name ?? null,
    paidBack: e.paidBackOn ? { on: e.paidBackOn, by: e.paidBackBy?.name ?? "", note: e.paidBackNote } : null,
    invoice: inv ? { id: inv.id, number: inv.number, status: inv.status as "draft" | "issued" } : null,
    canEdit: mine && e.status !== "approved",
    canReview: manage && !mine && e.status === "submitted",
    canPayBack: manage && e.status === "approved" && e.reimburse && !e.paidBackOn,
  };
}

/** Projects a person may put an expense on: Admin and Accounts any; a Team Lead the ones they lead or are on; Staff the ones they are on. */
function projectScope(ctx: AuthContext): Prisma.ProjectWhereInput {
  if (canManageExpenses(ctx.role)) return { firmId: ctx.firmId };
  const member: Prisma.ProjectWhereInput = { staffMembers: { some: { userId: ctx.userId } } };
  return { firmId: ctx.firmId, OR: ctx.role === "team_lead" ? [member, { teamLeadId: ctx.userId }] : [member] };
}
async function checkProject(tx: AuthTx, ctx: AuthContext, projectId: string | null) {
  if (!projectId) return;
  const p = await tx.project.findFirst({ where: { id: projectId, ...projectScope(ctx) }, select: { id: true } });
  if (!p) throw httpError("Choose one of your projects", 422);
}

// ── Expenses ────────────────────────────────────────────────────────────────────────────────────

export async function listExpenses(ctx: AuthContext): Promise<ExpenseList> {
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const manage = canManageExpenses(ctx.role);
    const [mine, projects, all] = await Promise.all([
      tx.expense.findMany({ where: { firmId: ctx.firmId, userId: ctx.userId }, orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }], take: 300, select: expenseSelect }),
      tx.project.findMany({ where: { ...projectScope(ctx), status: { not: "cancelled" } }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }),
      manage ? tx.expense.findMany({ where: { firmId: ctx.firmId }, orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }], take: 1000, select: expenseSelect }) : Promise.resolve([]),
    ]);
    const base: ExpenseList = { today: f.today, canManage: manage, mine: mine.map((e) => rowOf(ctx, e)), projects };
    if (!manage) return base;
    const rows = all.map((e) => rowOf(ctx, e));
    return { ...base, all: rows, toApprove: rows.filter((r) => r.canReview), toPayBack: rows.filter((r) => r.canPayBack) };
  });
}

async function oneRow(tx: AuthTx, ctx: AuthContext, id: string) {
  const e = await tx.expense.findFirst({ where: { id, firmId: ctx.firmId }, select: expenseSelect });
  if (!e) throw httpError("Expense not found", 404);
  return rowOf(ctx, e);
}
/** The expense, locked; somebody else's is "not found" unless the caller is Admin or Accounts. */
async function lockExpense(tx: AuthTx, ctx: AuthContext, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Expense" WHERE "id" = ${id} AND "firmId" = ${ctx.firmId} FOR UPDATE`;
  const e = await tx.expense.findFirst({ where: { id, firmId: ctx.firmId }, select: { id: true, userId: true, status: true, reimburse: true, paidBackOn: true } });
  if (!e || (e.userId !== ctx.userId && !canManageExpenses(ctx.role))) throw httpError("Expense not found", 404);
  return e;
}

export async function createExpense(ctx: AuthContext, body: unknown): Promise<ExpenseRow> {
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const input = parseExpense(body, f.today, ctx.role);
    await checkProject(tx, ctx, input.projectId);
    const auto = approvedOnEntry(ctx.role);
    const e = await tx.expense.create({
      data: { firmId: ctx.firmId, userId: ctx.userId, ...input, ...(auto ? { status: "approved", reviewedById: ctx.userId, reviewedAt: new Date() } : {}) },
      select: { id: true },
    });
    return oneRow(tx, ctx, e.id);
  });
}

/** The person's own expense while it is not approved. A rejected one goes back to "waiting". */
export async function updateExpense(ctx: AuthContext, id: string, body: unknown): Promise<ExpenseRow> {
  return withAuthTx(ctx, async (tx) => {
    const e = await lockExpense(tx, ctx, id);
    if (e.userId !== ctx.userId) throw httpError("Only the person who spent it can change an expense", 403);
    if (e.status === "approved") throw httpError("An approved expense cannot change", 409);
    const f = await firmOf(tx, ctx.firmId);
    const input = parseExpense(body, f.today, ctx.role);
    await checkProject(tx, ctx, input.projectId);
    const auto = approvedOnEntry(ctx.role);
    await tx.expense.update({
      where: { id },
      data: { ...input, rejectReason: "", ...(auto ? { status: "approved", reviewedById: ctx.userId, reviewedAt: new Date() } : { status: "submitted", reviewedById: null, reviewedAt: null }) },
    });
    return oneRow(tx, ctx, id);
  });
}

export async function deleteExpense(ctx: AuthContext, id: string): Promise<void> {
  return withAuthTx(ctx, async (tx) => {
    const e = await lockExpense(tx, ctx, id);
    if (e.userId !== ctx.userId) throw httpError("Only the person who spent it can delete an expense", 403);
    if (e.status === "approved") throw httpError("An approved expense stays in the records", 409);
    await tx.expense.delete({ where: { id } });
  });
}

/** Body { approve: true } or { approve: false, reason }. Never one's own. */
export async function reviewExpense(ctx: AuthContext, id: string, body: unknown): Promise<ExpenseRow> {
  requireManage(ctx, "approve expenses");
  const input = parseReview(body);
  return withAuthTx(ctx, async (tx) => {
    const e = await lockExpense(tx, ctx, id);
    if (e.userId === ctx.userId) throw httpError("Somebody else approves your own expense", 403);
    if (e.status !== "submitted") throw httpError(e.status === "approved" ? "This expense is already approved" : "This expense was rejected; its owner can change it and send it again", 409);
    await tx.expense.update({
      where: { id },
      data: input.approve
        ? { status: "approved", reviewedById: ctx.userId, reviewedAt: new Date(), rejectReason: "" }
        : { status: "rejected", reviewedById: ctx.userId, reviewedAt: new Date(), rejectReason: input.reason },
    });
    return oneRow(tx, ctx, id);
  });
}

/** Body { paidBackOn, note }. Only an approved expense the person paid themselves, once. */
export async function payBackExpense(ctx: AuthContext, id: string, body: unknown): Promise<ExpenseRow> {
  requireManage(ctx, "mark expenses paid back");
  return withAuthTx(ctx, async (tx) => {
    const e = await lockExpense(tx, ctx, id);
    const f = await firmOf(tx, ctx.firmId);
    const input = parsePaidBack(body, f.today);
    if (e.status !== "approved") throw httpError("Approve the expense first", 409);
    if (!e.reimburse) throw httpError("The firm paid this directly; there is nothing to pay back", 409);
    if (e.paidBackOn) throw httpError("This expense is already paid back", 409);
    await tx.expense.update({ where: { id }, data: { paidBackOn: input.paidBackOn, paidBackNote: input.note, paidBackAt: new Date(), paidBackById: ctx.userId } });
    return oneRow(tx, ctx, id);
  });
}

// ── A project's costs and profit ────────────────────────────────────────────────────────────────

/** Billed on the project without GST: issued invoices' taxable value less credit notes'. */
async function billedTx(tx: AuthTx, firmId: string, where: { projectId?: string; from?: string; to?: string }) {
  const range = where.from && where.to ? { gte: where.from, lte: where.to } : undefined;
  const [inv, cn] = await Promise.all([
    tx.invoice.aggregate({ where: { firmId, status: "issued", ...(where.projectId ? { projectId: where.projectId } : {}), ...(range ? { invoiceDate: range } : {}) }, _sum: { taxable: true } }),
    tx.creditNote.aggregate({ where: { firmId, invoice: { status: "issued", ...(where.projectId ? { projectId: where.projectId } : {}) }, ...(range ? { noteDate: range } : {}) }, _sum: { taxable: true } }),
  ]);
  return Math.round((n(inv._sum.taxable) - n(cn._sum.taxable)) * 100) / 100;
}
/** Received (money and TDS) on receipts that are not cancelled. */
async function receivedTx(tx: AuthTx, firmId: string, where: { projectId?: string; from?: string; to?: string }) {
  const r = await tx.receipt.aggregate({
    where: { firmId, status: "issued", ...(where.projectId ? { projectId: where.projectId } : {}), ...(where.from && where.to ? { receivedOn: { gte: where.from, lte: where.to } } : {}) },
    _sum: { amount: true, tds: true },
  });
  return Math.round((n(r._sum.amount) + n(r._sum.tds)) * 100) / 100;
}

/** Hours on the project's tasks per person (task timers; a stale open timer counts nothing), costed at today's rate. */
async function staffTimeTx(tx: AuthTx, ctx: AuthContext, projectId: string) {
  const sessions = await tx.taskWorkSession.findMany({
    where: { firmId: ctx.firmId, task: { projectId } },
    select: { id: true, firmId: true, userId: true, taskId: true, clientRevisionId: true, startedAt: true, endedAt: true, durationSeconds: true },
  });
  const stale = await staleOpenSessionIds(tx, ctx, sessions);
  const now = Date.now();
  const seconds = new Map<string, number>();
  for (const s of sessions) seconds.set(s.userId, (seconds.get(s.userId) ?? 0) + creditedSeconds(s, stale, now));
  const users = seconds.size
    ? await tx.user.findMany({ where: { firmId: ctx.firmId, id: { in: [...seconds.keys()] } }, select: { id: true, name: true, costRatePerHour: true } })
    : [];
  const rows = users.map((u) => ({ userId: u.id, name: u.name, seconds: seconds.get(u.id) ?? 0, rate: u.costRatePerHour ?? 0 }));
  return { staff: staffCosts(rows), noRate: rows.filter((r) => r.seconds > 0 && !(r.rate > 0)).map((r) => r.name).sort() };
}

export async function getProjectCosts(ctx: AuthContext, projectId: string): Promise<ProjectCosts> {
  requireManage(ctx, "see a project's costs");
  return withAuthTx(ctx, async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId }, select: { id: true, feeAgreed: true } });
    if (!p) throw httpError("Project not found", 404);
    const f = await firmOf(tx, ctx.firmId);
    const [expenses, payments, contractors] = await Promise.all([
      tx.expense.findMany({ where: { firmId: ctx.firmId, projectId, status: { not: "rejected" } }, orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }], select: expenseSelect }),
      tx.consultantPayment.findMany({ where: { firmId: ctx.firmId, projectId }, orderBy: [{ paidOn: "desc" }, { createdAt: "desc" }], include: { createdBy: { select: { name: true } } } }),
      tx.projectContractor.findMany({ where: { firmId: ctx.firmId, projectId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, discipline: true } }),
    ]);
    const rows = expenses.map((e) => rowOf(ctx, e));
    const expensesApproved = sumMoney(rows.filter((r) => r.status === "approved").map((r) => r.amount));
    const consultantTotal = sumMoney(payments.map((x) => n(x.amount)));
    const out: ProjectCosts = {
      today: f.today, canSeeProfit: canSeeProfit(ctx.role), expenses: rows, expensesApproved,
      expensesWaiting: sumMoney(rows.filter((r) => r.status === "submitted").map((r) => r.amount)),
      consultants: payments.map((x) => ({ id: x.id, payee: x.payee, contractorId: x.contractorId, paidOn: x.paidOn, amount: n(x.amount), note: x.note, by: x.createdBy.name })),
      consultantTotal, contractors,
    };
    if (!canSeeProfit(ctx.role)) return out;
    const [billed, received, time] = await Promise.all([billedTx(tx, ctx.firmId, { projectId }), receivedTx(tx, ctx.firmId, { projectId }), staffTimeTx(tx, ctx, projectId)]);
    const staffCost = sumMoney(time.staff.map((s) => s.cost));
    const costs = [expensesApproved, consultantTotal, staffCost];
    const fee = p.feeAgreed ? Math.round(p.feeAgreed * 100) / 100 : null;
    return { ...out, profit: { fee, billed, received, staff: time.staff, staffCost, noRate: time.noRate, onBilled: profitOf(billed, costs), onFee: fee ? profitOf(fee, costs) : null } };
  });
}

export async function addConsultantPayment(ctx: AuthContext, projectId: string, body: unknown) {
  requireManage(ctx, "record consultant payments");
  return withAuthTx(ctx, async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, firmId: ctx.firmId }, select: { id: true } });
    if (!p) throw httpError("Project not found", 404);
    const f = await firmOf(tx, ctx.firmId);
    const input = parseConsultantPayment(body, f.today);
    if (input.contractorId && !(await tx.projectContractor.findFirst({ where: { id: input.contractorId, projectId, firmId: ctx.firmId }, select: { id: true } }))) {
      throw httpError("Choose one of this project's consultants", 422);
    }
    await tx.consultantPayment.create({ data: { firmId: ctx.firmId, projectId, ...input, createdById: ctx.userId } });
    return { ok: true as const };
  });
}

export async function deleteConsultantPayment(ctx: AuthContext, projectId: string, id: string) {
  requireManage(ctx, "remove consultant payments");
  return withAuthTx(ctx, async (tx) => {
    const r = await tx.consultantPayment.deleteMany({ where: { id, projectId, firmId: ctx.firmId } });
    if (!r.count) throw httpError("Payment not found", 404);
    return { ok: true as const };
  });
}

// ── The firm's month ────────────────────────────────────────────────────────────────────────────

const lastDay = (month: string) => { const [y, m] = month.split("-").map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };

/** Fixed costs of a month and what came in and went out: billed (without GST), received, expenses, consultants, fixed costs. */
export async function getFirmMonth(ctx: AuthContext, monthParam: string | null): Promise<FirmMonth> {
  requireManage(ctx, "see the firm's costs");
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const month = monthParam ? parseMonth(monthParam) : f.today.slice(0, 7);
    const range = { from: `${month}-01`, to: lastDay(month) };
    const [costs, billed, received, exp, cons] = await Promise.all([
      tx.firmCost.findMany({ where: { firmId: ctx.firmId, month }, orderBy: { createdAt: "asc" }, include: { createdBy: { select: { name: true } } } }),
      billedTx(tx, ctx.firmId, range), receivedTx(tx, ctx.firmId, range),
      tx.expense.aggregate({ where: { firmId: ctx.firmId, status: "approved", spentOn: { gte: range.from, lte: range.to } }, _sum: { amount: true } }),
      tx.consultantPayment.aggregate({ where: { firmId: ctx.firmId, paidOn: { gte: range.from, lte: range.to } }, _sum: { amount: true } }),
    ]);
    const fixed = sumMoney(costs.map((c) => n(c.amount)));
    const expenses = n(exp._sum.amount), consultants = n(cons._sum.amount);
    return {
      month, today: f.today, costs: costs.map((c) => ({ id: c.id, category: c.category as FixedCostCategory, amount: n(c.amount), note: c.note, by: c.createdBy.name })),
      billed, received, expenses, consultants, fixed, net: Math.round((billed - sumMoney([expenses, consultants, fixed])) * 100) / 100,
    };
  });
}

export async function addFirmCost(ctx: AuthContext, body: unknown) {
  requireManage(ctx, "record fixed costs");
  const input = parseFirmCost(body);
  return withAuthTx(ctx, async (tx) => {
    await tx.firmCost.create({ data: { firmId: ctx.firmId, ...input, createdById: ctx.userId } });
    return { ok: true as const };
  });
}

export async function deleteFirmCost(ctx: AuthContext, id: string) {
  requireManage(ctx, "remove fixed costs");
  return withAuthTx(ctx, async (tx) => {
    const r = await tx.firmCost.deleteMany({ where: { id, firmId: ctx.firmId } });
    if (!r.count) throw httpError("Cost not found", 404);
    return { ok: true as const };
  });
}

/** Before a project is deleted: approved expenses and consultant payments keep it; expenses still waiting or rejected go with it. */
export async function clearProjectCostsTx(tx: AuthTx, firmId: string, projectId: string) {
  if (await tx.expense.findFirst({ where: { firmId, projectId, status: "approved" }, select: { id: true } })
    || await tx.consultantPayment.findFirst({ where: { firmId, projectId }, select: { id: true } })) {
    throw httpError("This project has approved expenses or consultant payments, so it cannot be deleted. Cancel the project instead.", 409);
  }
  await tx.expense.deleteMany({ where: { firmId, projectId, status: { not: "approved" } } });
}

