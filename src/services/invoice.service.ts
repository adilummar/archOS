/**
 * The firm's own invoices to its clients (docs/FIRM_BUSINESS_PLAN.md step 3a, migration 20261223). Admin and Accounts only: nothing here is
 * ever sent to a Team Lead or Staff. A draft changes freely; issuing numbers and locks it (the database refuses later changes), and from then
 * on it can only be cancelled. Numbers come from one series per firm and financial year, handed out under a lock, so there are no gaps.
 */
import type { AuthContext } from "./auth.service";
import type { Prisma } from "@prisma/client";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { addDays } from "@/lib/staff-calendar";
import { getTodayInTimezone } from "@/lib/timezone";
import { financialYear, invoiceNumber } from "@/lib/billing";
import { companyOf, COMPANY_SELECT } from "@/lib/company-details";
import { parseText } from "@/lib/platform-firm-input";
import {
  canChangeInvoiceSettings, canInvoice, dateProblem, invoiceTotals, parseDraft, parseInvoiceSettings, sellerProblems, suggestPrefix,
  type InvoiceSettingsInput, type InvoiceStatus, type SellerSnapshot, type Totals,
} from "@/lib/invoices";
import { addMoney, type InvoiceBalance } from "@/lib/receipts";
import { invoiceBalances, projectReceipts } from "./receipt-balances";
import { EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/expenses";

/** "Site visit, 12 Dec 2026: cab to Kakkanad" */
const expenseLabel = (e: { category: string; spentOn: string; note: string }) =>
  `${EXPENSE_CATEGORIES[e.category as ExpenseCategory] ?? "Expense"}, ${new Date(`${e.spentOn}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}${e.note ? `: ${e.note}` : ""}`.slice(0, 300);

export interface InvoiceSettingsView {
  canEdit: boolean;
  /** false = never saved: the prefix shown is only a suggestion. */
  saved: boolean;
  settings: InvoiceSettingsInput;
  /** The Company Details the invoices are issued under. */
  seller: { legalName: string; address: string; stateCode: string; gstin: string };
  problems: string[];
}
export interface InvoiceListRow {
  id: string; number: string | null; status: InvoiceStatus; invoiceDate: string; dueDate: string; buyerName: string; total: number;
  projectId: string; projectName: string;
  /** Issued invoices only: what was received (TDS included), credited and is still due (step 3b). */
  pay: InvoiceBalance | null;
}
export interface InvoiceLineView { id: string; milestoneId: string | null; expenseId: string | null; description: string; amount: number }
export interface InvoiceView extends InvoiceListRow {
  version: string; financialYear: number | null; clientId: string | null; notes: string;
  buyer: { name: string; address: string; gstin: string; stateCode: string };
  lines: InvoiceLineView[];
  totals: Totals;
  /** Frozen when issued; for a draft, the details it would be issued under today. */
  seller: SellerSnapshot;
  issuedAt: string | null; issuedBy: string | null; cancelledAt: string | null; cancelledBy: string | null; cancelReason: string | null;
  createdBy: string;
  /** Drafts only: what still blocks issuing, and the payments of the project that are on no other invoice. */
  problems: string[];
  available: Array<{ id: string; name: string; amount: number }>;
  /** Drafts only (step 5): approved expenses of the project to be charged to the client, on no other invoice. */
  availableExpenses: Array<{ id: string; label: string; amount: number }>;
  canChangeSettings: boolean;
  /** The GST rate a draft would be issued with today (0 without a GSTIN). */
  draftGstRate: number;
  today: string;
  /** Step 3b: the receipts and credit notes on this invoice, the project's advance, and whether it may still be cancelled. */
  money: {
    receipts: Array<{ id: string; number: string; receivedOn: string; amount: number }>;
    creditNotes: Array<{ id: string; number: string; noteDate: string; taxable: number; total: number; reason: string }>;
    advance: number;
    canCancel: boolean;
    /** Step 3c: payment reminders sent for this invoice, newest first. */
    reminders: Array<{ sentOn: string; channel: "whatsapp" | "email" | "other"; by: string }>;
  };
}

function requireInvoicing(ctx: AuthContext) {
  if (!canInvoice(ctx.role)) throw httpError("Only an Admin or Accounts can work with invoices", 403);
}
export const n = (v: Prisma.Decimal | number | null | undefined): number => (v === null || v === undefined ? 0 : Math.round(Number(v) * 100) / 100);
/** One lock per firm for numbers and for which payment is on which invoice. */
export const lockFirm = (tx: AuthTx, firmId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`archos_invoice:${firmId}`}))`;

export async function firmOf(tx: AuthTx, firmId: string) {
  const [firm, settings] = await Promise.all([
    tx.firm.findUniqueOrThrow({ where: { id: firmId }, select: { ...COMPANY_SELECT, name: true, timezone: true, phone: true, email: true } }),
    tx.invoiceSettings.findUnique({ where: { firmId } }),
  ]);
  const company = companyOf(firm);
  const s: InvoiceSettingsInput = settings
    ? { prefix: settings.prefix, sacCode: settings.sacCode, gstRate: n(settings.gstRate), dueDays: settings.dueDays, paymentNote: settings.paymentNote, terms: settings.terms }
    : { prefix: "", sacCode: "", gstRate: 18, dueDays: 15, paymentNote: "", terms: "" };
  const seller: SellerSnapshot = {
    legalName: company.legalName, address: company.address, stateCode: company.stateCode, gstin: company.gstin, pan: company.pan,
    email: company.billingEmail || firm.email, phone: firm.phone, sacCode: s.sacCode, paymentNote: s.paymentNote, terms: s.terms,
  };
  return {
    seller, settings: s, saved: !!settings, firmName: firm.name,
    today: getTodayInTimezone(firm.timezone || "Asia/Kolkata"),
    problems: sellerProblems({ ...seller, prefix: s.prefix }),
  };
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────────

export async function getInvoiceSettings(ctx: AuthContext): Promise<InvoiceSettingsView> {
  requireInvoicing(ctx);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    return {
      canEdit: canChangeInvoiceSettings(ctx.role), saved: f.saved,
      settings: f.saved ? f.settings : { ...f.settings, prefix: suggestPrefix(f.seller.legalName || f.firmName) },
      seller: { legalName: f.seller.legalName, address: f.seller.address, stateCode: f.seller.stateCode, gstin: f.seller.gstin },
      problems: f.problems,
    };
  });
}

export async function saveInvoiceSettings(ctx: AuthContext, body: unknown): Promise<InvoiceSettingsView> {
  if (!canChangeInvoiceSettings(ctx.role)) throw httpError("Only an Admin can change the invoice settings", 403);
  const input = parseInvoiceSettings(body);
  await withAuthTx(ctx, async (tx) => {
    const company = companyOf(await tx.firm.findUniqueOrThrow({ where: { id: ctx.firmId }, select: COMPANY_SELECT }));
    if (company.gstin && !input.sacCode) throw httpError("A GST invoice needs a SAC code. Your accountant can tell you the right one", 422);
    await tx.invoiceSettings.upsert({ where: { firmId: ctx.firmId }, create: { firmId: ctx.firmId, ...input }, update: input });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, entity: "firm", entityId: ctx.firmId, action: "UPDATE", description: "Invoice settings updated" } });
  });
  return getInvoiceSettings(ctx);
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────

const listSelect = {
  id: true, number: true, status: true, invoiceDate: true, dueDate: true, buyerName: true, total: true, projectId: true,
  project: { select: { name: true } },
} satisfies Prisma.InvoiceSelect;
type ListRow = Prisma.InvoiceGetPayload<{ select: typeof listSelect }>;
const listRow = (i: ListRow): InvoiceListRow => ({
  id: i.id, number: i.number, status: i.status as InvoiceStatus, invoiceDate: i.invoiceDate, dueDate: i.dueDate, buyerName: i.buyerName,
  total: n(i.total), projectId: i.projectId, projectName: i.project.name, pay: null,
});

/** Newest first, drafts on top. */
export async function listInvoices(ctx: AuthContext, opts: { projectId?: string | null } = {}): Promise<InvoiceListRow[]> {
  requireInvoicing(ctx);
  return withAuthTx(ctx, async (tx) => {
    const rows = await tx.invoice.findMany({
      where: { firmId: ctx.firmId, ...(opts.projectId ? { projectId: opts.projectId } : {}) }, select: listSelect,
      orderBy: [{ financialYear: { sort: "desc", nulls: "first" } }, { sequence: "desc" }, { createdAt: "desc" }], take: 500,
    });
    const balances = await invoiceBalances(tx, ctx.firmId, rows.filter((r) => r.status === "issued").map((r) => r.id));
    return rows.map((r) => ({ ...listRow(r), pay: balances.get(r.id) ?? null }));
  });
}

const fullSelect = {
  ...listSelect, financialYear: true, clientId: true, notes: true, seller: true, buyerAddress: true, buyerGstin: true, buyerState: true,
  taxable: true, gstRate: true, cgst: true, sgst: true, igst: true, issuedAt: true, cancelledAt: true, cancelReason: true, updatedAt: true,
  createdBy: { select: { name: true } }, issuedBy: { select: { name: true } }, cancelledBy: { select: { name: true } },
  lines: { orderBy: [{ order: "asc" }, { id: "asc" }], select: { id: true, milestoneId: true, expenseId: true, description: true, amount: true } },
} satisfies Prisma.InvoiceSelect;

/** The payments of a project that are on no invoice, or only on cancelled ones (or on this draft). */
async function freeMilestones(tx: AuthTx, firmId: string, projectId: string, exceptInvoiceId: string | null) {
  return tx.paymentMilestone.findMany({
    where: { firmId, projectId, invoiceLines: { none: { invoice: { status: { not: "cancelled" }, ...(exceptInvoiceId ? { id: { not: exceptInvoiceId } } : {}) } } } },
    orderBy: [{ order: "asc" }, { id: "asc" }], select: { id: true, name: true, amount: true },
  });
}

/** Approved expenses of a project to be charged to the client, on no invoice, or only on cancelled ones (or on this draft). */
async function freeExpenses(tx: AuthTx, firmId: string, projectId: string, exceptInvoiceId: string | null) {
  const rows = await tx.expense.findMany({
    where: { firmId, projectId, status: "approved", chargeToClient: true, invoiceLines: { none: { invoice: { status: { not: "cancelled" }, ...(exceptInvoiceId ? { id: { not: exceptInvoiceId } } : {}) } } } },
    orderBy: [{ spentOn: "asc" }, { id: "asc" }], select: { id: true, category: true, spentOn: true, note: true, amount: true },
  });
  return rows.map((e) => ({ id: e.id, label: expenseLabel(e), amount: n(e.amount) }));
}

/** Receipts (per receipt, what is on this invoice now) and credit notes of an invoice, and the advance its project holds. */
async function moneyOn(tx: AuthTx, firmId: string, invoiceId: string, projectId: string, issued: boolean): Promise<InvoiceView["money"]> {
  const [allocations, notes, reminders] = await Promise.all([
    tx.receiptAllocation.findMany({ where: { firmId, invoiceId, receipt: { status: "issued" } }, select: { amount: true, receipt: { select: { id: true, number: true, receivedOn: true } } } }),
    tx.creditNote.findMany({ where: { firmId, invoiceId }, orderBy: [{ financialYear: "asc" }, { sequence: "asc" }], select: { id: true, number: true, noteDate: true, taxable: true, total: true, reason: true } }),
    issued ? tx.invoiceReminder.findMany({ where: { firmId, invoiceId }, orderBy: [{ sentOn: "desc" }, { createdAt: "desc" }], take: 50, select: { sentOn: true, channel: true, createdBy: { select: { name: true } } } }) : Promise.resolve([]),
  ]);
  const per = new Map<string, { id: string; number: string; receivedOn: string; amount: number }>();
  for (const a of allocations) {
    const cur = per.get(a.receipt.id) ?? { ...a.receipt, amount: 0 };
    per.set(a.receipt.id, { ...cur, amount: addMoney(cur.amount, n(a.amount)) });
  }
  const receipts = [...per.values()].filter((r) => r.amount > 0).sort((a, b) => (a.receivedOn < b.receivedOn ? -1 : 1));
  const advance = issued ? addMoney(...(await projectReceipts(tx, firmId, projectId)).map((r) => r.left)) : 0;
  return {
    receipts, creditNotes: notes.map((c) => ({ ...c, taxable: n(c.taxable), total: n(c.total) })), advance,
    canCancel: issued && !receipts.length && !notes.length,
    reminders: reminders.map((r) => ({ sentOn: r.sentOn, channel: r.channel as "whatsapp" | "email" | "other", by: r.createdBy.name })),
  };
}

async function view(tx: AuthTx, ctx: AuthContext, id: string): Promise<InvoiceView> {
  const i = await tx.invoice.findFirst({ where: { id, firmId: ctx.firmId }, select: fullSelect });
  if (!i) throw httpError("Invoice not found", 404);
  const draft = i.status === "draft";
  const f = await firmOf(tx, ctx.firmId);
  const seller = draft ? f.seller : (i.seller as unknown as SellerSnapshot);
  const pay = i.status === "issued" ? (await invoiceBalances(tx, ctx.firmId, [id])).get(id) ?? null : null;
  const money = await moneyOn(tx, ctx.firmId, id, i.projectId, i.status === "issued");
  return {
    ...listRow(i), pay, money, version: i.updatedAt.toISOString(), financialYear: i.financialYear, clientId: i.clientId, notes: i.notes,
    buyer: { name: i.buyerName, address: i.buyerAddress, gstin: i.buyerGstin, stateCode: i.buyerState },
    lines: i.lines.map((l) => ({ id: l.id, milestoneId: l.milestoneId, expenseId: l.expenseId, description: l.description, amount: n(l.amount) })),
    totals: { taxable: n(i.taxable), gstRate: n(i.gstRate), cgst: n(i.cgst), sgst: n(i.sgst), igst: n(i.igst), total: n(i.total) },
    seller,
    issuedAt: i.issuedAt?.toISOString() ?? null, issuedBy: i.issuedBy?.name ?? null,
    cancelledAt: i.cancelledAt?.toISOString() ?? null, cancelledBy: i.cancelledBy?.name ?? null, cancelReason: i.cancelReason,
    createdBy: i.createdBy.name,
    problems: draft ? f.problems : [],
    available: draft ? (await freeMilestones(tx, ctx.firmId, i.projectId, i.id)).map((m) => ({ id: m.id, name: m.name, amount: n(m.amount) })) : [],
    availableExpenses: draft ? await freeExpenses(tx, ctx.firmId, i.projectId, i.id) : [],
    canChangeSettings: canChangeInvoiceSettings(ctx.role),
    draftGstRate: f.seller.gstin ? f.settings.gstRate : 0,
    today: f.today,
  };
}

export async function getInvoice(ctx: AuthContext, id: string): Promise<InvoiceView> {
  requireInvoicing(ctx);
  return withAuthTx(ctx, (tx) => view(tx, ctx, id));
}

// ── Drafts ──────────────────────────────────────────────────────────────────────────────────────

/** Lines of a draft: a scheduled payment always carries its amount from the schedule. Checks that each one is free. */
async function resolveLines(tx: AuthTx, firmId: string, projectId: string, invoiceId: string | null, lines: Array<{ milestoneId: string | null; expenseId: string | null; description: string; amount: number }>) {
  const wanted = lines.flatMap((l) => l.milestoneId ?? []);
  const wantedExpenses = lines.flatMap((l) => l.expenseId ?? []);
  if (!wanted.length && !wantedExpenses.length) return lines;
  const free = new Map(wanted.length ? (await freeMilestones(tx, firmId, projectId, invoiceId)).map((m) => [m.id, n(m.amount)]) : []);
  const freeExp = new Map(wantedExpenses.length ? (await freeExpenses(tx, firmId, projectId, invoiceId)).map((e) => [e.id, e.amount]) : []);
  return lines.map((l) => {
    if (l.expenseId) {
      const amount = freeExp.get(l.expenseId);
      if (amount === undefined) throw httpError(`"${l.description}" is not an approved expense of this project to charge, or it is already on another invoice`, 409);
      return { ...l, amount };
    }
    if (!l.milestoneId) return l;
    const amount = free.get(l.milestoneId);
    if (amount === undefined) throw httpError(`"${l.description}" is not a payment of this project, or it is already on another invoice`, 409);
    return { ...l, amount };
  });
}

/** Starts a draft for a project, with the chosen payments of its schedule. The client's details are copied in and can be changed. */
export async function createDraft(ctx: AuthContext, body: unknown): Promise<InvoiceView> {
  requireInvoicing(ctx);
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const projectId = typeof b.projectId === "string" ? b.projectId : "";
  const milestoneIds = Array.isArray(b.milestoneIds) ? [...new Set(b.milestoneIds.filter((x): x is string => typeof x === "string"))] : [];
  return withAuthTx(ctx, async (tx) => {
    await lockFirm(tx, ctx.firmId);
    const p = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId },
      select: { id: true, name: true, clientName: true, clientId: true, client: { select: { name: true, company: true, address: true, gstin: true, stateCode: true } } },
    });
    if (!p) throw httpError("Project not found", 404);
    const f = await firmOf(tx, ctx.firmId);
    const free = await freeMilestones(tx, ctx.firmId, projectId, null);
    const chosen = milestoneIds.map((id) => free.find((m) => m.id === id) ?? null);
    if (chosen.some((m) => !m)) throw httpError("One of these payments is already on another invoice. Reload the page and try again.", 409);
    const c = p.client;
    const buyer = {
      buyerName: (c ? c.company || c.name : p.clientName || "").trim() || p.name,
      buyerAddress: c?.address ?? "", buyerGstin: c?.gstin ?? "", buyerState: c?.stateCode || c?.gstin?.slice(0, 2) || "",
    };
    const lines = chosen.map((m, order) => ({ milestoneId: m!.id, description: m!.name, amount: n(m!.amount), order }));
    const totals = invoiceTotals(lines.map((l) => l.amount), { ...f.seller, gstRate: f.settings.gstRate }, buyer.buyerState);
    const inv = await tx.invoice.create({
      data: {
        firmId: ctx.firmId, projectId, clientId: p.clientId, ...buyer, invoiceDate: f.today, dueDate: addDays(f.today, f.settings.dueDays),
        taxable: totals.taxable, gstRate: totals.gstRate, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total,
        createdById: ctx.userId, lines: { create: lines.map((l) => ({ ...l, firmId: ctx.firmId })) },
      },
      select: { id: true },
    });
    return view(tx, ctx, inv.id);
  });
}

async function lockedDraft(tx: AuthTx, ctx: AuthContext, id: string) {
  await lockFirm(tx, ctx.firmId);
  const i = await tx.invoice.findFirst({ where: { id, firmId: ctx.firmId }, select: { id: true, status: true, projectId: true, updatedAt: true, number: true } });
  if (!i) throw httpError("Invoice not found", 404);
  if (i.status !== "draft") throw httpError("This invoice has been issued, so it cannot be changed any more. Cancel it if it is wrong.", 409);
  return i;
}

export async function saveDraft(ctx: AuthContext, id: string, body: unknown): Promise<InvoiceView> {
  requireInvoicing(ctx);
  const input = parseDraft(body);
  return withAuthTx(ctx, async (tx) => {
    const i = await lockedDraft(tx, ctx, id);
    if (input.version !== i.updatedAt.toISOString()) throw httpError("Somebody else changed this draft in the meantime. Close it and open it again.", 409);
    const f = await firmOf(tx, ctx.firmId);
    const lines = await resolveLines(tx, ctx.firmId, i.projectId, i.id, input.lines);
    const totals = invoiceTotals(lines.map((l) => l.amount), { ...f.seller, gstRate: f.settings.gstRate }, input.buyer.stateCode);
    await tx.invoiceLine.deleteMany({ where: { invoiceId: id, firmId: ctx.firmId } });
    await tx.invoice.update({
      where: { id },
      data: {
        invoiceDate: input.invoiceDate, dueDate: input.dueDate, notes: input.notes,
        buyerName: input.buyer.name, buyerAddress: input.buyer.address, buyerGstin: input.buyer.gstin, buyerState: input.buyer.stateCode,
        taxable: totals.taxable, gstRate: totals.gstRate, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total,
        lines: { create: lines.map((l, order) => ({ ...l, order, firmId: ctx.firmId })) },
      },
    });
    return view(tx, ctx, id);
  });
}

export async function deleteDraft(ctx: AuthContext, id: string): Promise<void> {
  requireInvoicing(ctx);
  await withAuthTx(ctx, async (tx) => {
    await lockedDraft(tx, ctx, id);
    await tx.invoice.delete({ where: { id } });
  });
}

// ── Issuing and cancelling ──────────────────────────────────────────────────────────────────────

/** Gives the draft the next number of the year, freezes the seller's details and the tax, and locks it. */
export async function issueInvoice(ctx: AuthContext, id: string, body: unknown): Promise<InvoiceView> {
  requireInvoicing(ctx);
  const version = (body as { version?: unknown } | null)?.version;
  return withAuthTx(ctx, async (tx) => {
    const draft = await lockedDraft(tx, ctx, id);
    if (version !== draft.updatedAt.toISOString()) throw httpError("Somebody else changed this draft in the meantime. Close it and open it again.", 409);
    const i = await tx.invoice.findFirstOrThrow({ where: { id }, select: { invoiceDate: true, buyerState: true, projectId: true, lines: { select: { milestoneId: true, expenseId: true, description: true, amount: true } } } });
    const f = await firmOf(tx, ctx.firmId);
    if (f.problems.length) throw httpError(`Before the first invoice: ${f.problems.join(". ")}.`, 422);
    if (!i.lines.length) throw httpError("Add at least one line", 422);
    const fy = financialYear(i.invoiceDate);
    const last = await tx.invoice.findFirst({ where: { firmId: ctx.firmId, financialYear: fy, status: { not: "draft" } }, orderBy: { sequence: "desc" }, select: { sequence: true, invoiceDate: true } });
    const problem = dateProblem(i.invoiceDate, f.today, last?.invoiceDate ?? null);
    if (problem) throw httpError(problem, 422);
    // The schedule may have changed since the draft was saved: the amounts are taken again.
    const lines = await resolveLines(tx, ctx.firmId, i.projectId, id, i.lines.map((l) => ({ milestoneId: l.milestoneId, expenseId: l.expenseId, description: l.description, amount: n(l.amount) })));
    const before = i.lines.map((l) => n(l.amount)).join();
    if (lines.map((l) => l.amount).join() !== before) throw httpError("A payment of the schedule changed since this draft was saved. Look at the draft again and save it.", 409);
    const totals = invoiceTotals(lines.map((l) => l.amount), { ...f.seller, gstRate: f.settings.gstRate }, i.buyerState);
    const sequence = (last?.sequence ?? 0) + 1;
    const number = invoiceNumber(f.settings.prefix, fy, sequence);
    await tx.invoice.update({
      where: { id },
      data: {
        status: "issued", number, financialYear: fy, sequence, seller: f.seller as unknown as Prisma.InputJsonValue, issuedAt: new Date(), issuedById: ctx.userId,
        taxable: totals.taxable, gstRate: totals.gstRate, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total,
      },
    });
    // Everybody on the project can read the activity log, so it carries no amounts.
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: i.projectId, entity: "project", entityId: i.projectId, action: "updated", description: `Invoice ${number} was issued` } });
    return view(tx, ctx, id);
  });
}

/** An issued invoice stays, with its number, marked cancelled. Its payments can be billed again. */
export async function cancelInvoice(ctx: AuthContext, id: string, body: unknown): Promise<InvoiceView> {
  requireInvoicing(ctx);
  const reason = parseText((body as { reason?: unknown } | null)?.reason, "The reason", 300, true);
  return withAuthTx(ctx, async (tx) => {
    await lockFirm(tx, ctx.firmId);
    const i = await tx.invoice.findFirst({ where: { id, firmId: ctx.firmId }, select: { status: true, number: true, projectId: true } });
    if (!i) throw httpError("Invoice not found", 404);
    if (i.status === "draft") throw httpError("A draft is deleted, not cancelled", 409);
    if (i.status === "cancelled") throw httpError("This invoice is already cancelled", 409);
    const settled = (await invoiceBalances(tx, ctx.firmId, [id])).get(id);
    if (settled && (settled.received > 0 || settled.credited > 0)) {
      throw httpError("This invoice has a payment or a credit note on it, so it cannot be cancelled. Make a credit note to correct it.", 409);
    }
    await tx.invoice.update({ where: { id }, data: { status: "cancelled", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: reason } });
    await tx.activityLog.create({ data: { firmId: ctx.firmId, userId: ctx.userId, projectId: i.projectId, entity: "project", entityId: i.projectId, action: "updated", description: `Invoice ${i.number} was cancelled` } });
    return view(tx, ctx, id);
  });
}

// ── For other services ──────────────────────────────────────────────────────────────────────────

/** Before a project is deleted: drafts go with it, an issued or cancelled invoice (or money received) keeps it. */
export async function clearProjectInvoicesTx(tx: AuthTx, firmId: string, projectId: string) {
  if (await tx.receipt.findFirst({ where: { firmId, projectId }, select: { id: true } })) {
    throw httpError("Money was received for this project, so it cannot be deleted. Cancel the project instead.", 409);
  }
  if (await tx.invoice.findFirst({ where: { firmId, projectId, status: { not: "draft" } }, select: { id: true } })) {
    throw httpError("This project has invoices, so it cannot be deleted. Cancel the project instead.", 409);
  }
  await tx.invoice.deleteMany({ where: { firmId, projectId, status: "draft" } });
}
