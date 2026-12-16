/**
 * Who owes what, client statements and payment reminders (docs/FIRM_BUSINESS_PLAN.md step 3c, migration 20261228). Admin and Accounts only:
 * nothing here is ever sent to a Team Lead or Staff. A "client" is a linked client (all its projects) or, for a project without a linked
 * client, that project alone (key c:<clientId> or p:<projectId>). The pure rules are in src/lib/collections.ts.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { httpError } from "./event.service";
import { canInvoice } from "@/lib/invoices";
import { addMoney } from "@/lib/receipts";
import {
  ageTotals, bucketOf, daysLate, longDay, overdueOf, parseReminder, statementLedger, statementRange,
  type Bucket, type BucketTotals, type Channel, type Ledger, type LedgerEntry,
} from "@/lib/collections";
import { firmOf, n } from "./invoice.service";
import { advancesByProject, invoiceBalances } from "./receipt-balances";

function requireMoney(ctx: AuthContext) {
  if (!canInvoice(ctx.role)) throw httpError("Only an Admin or Accounts can see who owes what", 403);
}

export interface Reminded { sentOn: string; channel: Channel; count: number }
export interface OwedInvoice {
  id: string; number: string; invoiceDate: string; dueDate: string; projectId: string; projectName: string;
  total: number; balance: number; daysLate: number; bucket: Bucket; reminded: Reminded | null;
}
export interface OwedClient {
  key: string; name: string; company: string; phone: string; email: string; projects: Array<{ id: string; name: string }>;
  total: number; overdue: number; buckets: BucketTotals; advance: number; reminded: Reminded | null; invoices: OwedInvoice[];
}
export interface Outstanding {
  today: string; firmName: string; paymentNote: string;
  total: number; overdue: number; overdueCount: number; buckets: BucketTotals; clients: OwedClient[];
}

const keyOf = (p: { id: string; clientId: string | null }) => (p.clientId ? `c:${p.clientId}` : `p:${p.id}`);
const later = (a: Reminded | null, b: Reminded | null) => (!a ? b : !b ? a : b.sentOn > a.sentOn ? b : a);

/** The last reminder per invoice and how many were sent. */
async function remindersOf(tx: AuthTx, firmId: string, invoiceIds: string[]): Promise<Map<string, Reminded>> {
  if (!invoiceIds.length) return new Map();
  const rows = await tx.invoiceReminder.findMany({
    where: { firmId, invoiceId: { in: invoiceIds } }, orderBy: [{ sentOn: "asc" }, { createdAt: "asc" }], select: { invoiceId: true, sentOn: true, channel: true },
  });
  const out = new Map<string, Reminded>();
  for (const r of rows) out.set(r.invoiceId, { sentOn: r.sentOn, channel: r.channel as Channel, count: (out.get(r.invoiceId)?.count ?? 0) + 1 });
  return out;
}

/** Issued invoices that still ask for money, grouped by client, with their age (counted from the due date). */
export async function getOutstanding(ctx: AuthContext): Promise<Outstanding> {
  requireMoney(ctx);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const rows = await tx.invoice.findMany({
      where: { firmId: ctx.firmId, status: "issued" },
      orderBy: [{ dueDate: "asc" }, { financialYear: "asc" }, { sequence: "asc" }],
      select: {
        id: true, number: true, invoiceDate: true, dueDate: true, buyerName: true, projectId: true,
        project: { select: { id: true, name: true, clientId: true, clientName: true, client: { select: { name: true, company: true, phone: true, email: true } } } },
      },
    });
    const balances = await invoiceBalances(tx, ctx.firmId, rows.map((r) => r.id));
    const open = rows.filter((r) => (balances.get(r.id)?.balance ?? 0) > 0);
    const [reminded, held] = await Promise.all([remindersOf(tx, ctx.firmId, open.map((r) => r.id)), advancesByProject(tx, ctx.firmId)]);
    // Advances count for every project of the client, also those without an open invoice.
    const heldProjects = held.size ? await tx.project.findMany({ where: { firmId: ctx.firmId, id: { in: [...held.keys()] } }, select: { id: true, clientId: true } }) : [];
    const advanceBy = new Map<string, number>();
    for (const p of heldProjects) advanceBy.set(keyOf(p), addMoney(advanceBy.get(keyOf(p)) ?? 0, held.get(p.id) ?? 0));

    const groups = new Map<string, OwedClient>();
    for (const r of open) {
      const b = balances.get(r.id)!;
      const key = keyOf(r.project);
      const c = r.project.client;
      const g = groups.get(key) ?? {
        key, name: c?.name || r.project.clientName || r.buyerName || r.project.name, company: c?.company ?? "", phone: c?.phone ?? "", email: c?.email ?? "",
        projects: [], total: 0, overdue: 0, buckets: ageTotals([], f.today), advance: advanceBy.get(key) ?? 0, reminded: null, invoices: [],
      };
      if (!g.projects.some((p) => p.id === r.projectId)) g.projects.push({ id: r.projectId, name: r.project.name });
      const rem = reminded.get(r.id) ?? null;
      g.invoices.push({
        id: r.id, number: r.number ?? "", invoiceDate: r.invoiceDate, dueDate: r.dueDate, projectId: r.projectId, projectName: r.project.name,
        total: b.total, balance: b.balance, daysLate: daysLate(r.dueDate, f.today), bucket: bucketOf(r.dueDate, f.today), reminded: rem,
      });
      g.reminded = later(g.reminded, rem);
      groups.set(key, g);
    }
    const clients = [...groups.values()].map((g) => {
      const buckets = ageTotals(g.invoices, f.today);
      return { ...g, buckets, total: addMoney(...g.invoices.map((i) => i.balance)), overdue: overdueOf(buckets) };
    }).sort((a, b) => b.overdue - a.overdue || b.total - a.total || a.name.localeCompare(b.name));
    const buckets = ageTotals(clients.flatMap((c) => c.invoices), f.today);
    return {
      today: f.today, firmName: f.seller.legalName || f.firmName, paymentNote: f.settings.paymentNote,
      total: addMoney(...clients.map((c) => c.total)), overdue: overdueOf(buckets),
      overdueCount: clients.reduce((s, c) => s + c.invoices.filter((i) => i.daysLate > 0).length, 0), buckets, clients,
    };
  });
}

// ── Statement ───────────────────────────────────────────────────────────────────────────────────

export interface Statement extends Ledger {
  key: string; from: string; to: string; today: string; projectId: string | null;
  client: { name: string; company: string; address: string; gstin: string; phone: string; email: string };
  projects: Array<{ id: string; name: string }>;
  seller: { legalName: string; address: string; gstin: string; phone: string; email: string };
}

const METHOD: Record<string, string> = { bank: "bank transfer", upi: "UPI", cheque: "cheque", cash: "cash", card: "card", other: "other" };

export async function getStatement(ctx: AuthContext, q: { key: string | null; from: string | null; to: string | null; projectId: string | null }): Promise<Statement> {
  requireMoney(ctx);
  const key = q.key ?? "";
  const m = /^([cp]):([0-9A-Za-z_-]{1,64})$/.exec(key);
  if (!m) throw httpError("Choose a client", 422);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const { from, to } = statementRange(q.from, q.to, f.today);
    let client: Statement["client"];
    let projects: Array<{ id: string; name: string }>;
    if (m[1] === "c") {
      const c = await tx.client.findFirst({ where: { id: m[2], firmId: ctx.firmId }, select: { name: true, company: true, address: true, gstin: true, phone: true, email: true, projects: { orderBy: { name: "asc" }, select: { id: true, name: true } } } });
      if (!c) throw httpError("Client not found", 404);
      client = { name: c.name, company: c.company ?? "", address: c.address ?? "", gstin: c.gstin ?? "", phone: c.phone ?? "", email: c.email };
      projects = c.projects;
    } else {
      const p = await tx.project.findFirst({ where: { id: m[2], firmId: ctx.firmId }, select: { id: true, name: true, clientId: true, clientName: true } });
      if (!p || p.clientId) throw httpError("Client not found", 404);
      const last = await tx.invoice.findFirst({ where: { firmId: ctx.firmId, projectId: p.id, status: "issued" }, orderBy: [{ financialYear: "desc" }, { sequence: "desc" }], select: { buyerName: true, buyerAddress: true, buyerGstin: true } });
      client = { name: p.clientName || last?.buyerName || p.name, company: "", address: last?.buyerAddress ?? "", gstin: last?.buyerGstin ?? "", phone: "", email: "" };
      projects = [{ id: p.id, name: p.name }];
    }
    if (q.projectId && !projects.some((p) => p.id === q.projectId)) throw httpError("That project is not one of this client's", 422);
    const ids = q.projectId ? [q.projectId] : projects.map((p) => p.id);
    const name = new Map(projects.map((p) => [p.id, p.name]));
    const [invoices, receipts, notes] = await Promise.all([
      tx.invoice.findMany({ where: { firmId: ctx.firmId, projectId: { in: ids }, status: "issued", invoiceDate: { lte: to } }, select: { id: true, number: true, invoiceDate: true, dueDate: true, projectId: true, total: true } }),
      tx.receipt.findMany({ where: { firmId: ctx.firmId, projectId: { in: ids }, status: "issued", receivedOn: { lte: to } }, select: { id: true, number: true, receivedOn: true, projectId: true, amount: true, tds: true, method: true, reference: true } }),
      tx.creditNote.findMany({ where: { firmId: ctx.firmId, projectId: { in: ids }, noteDate: { lte: to } }, select: { id: true, number: true, noteDate: true, projectId: true, total: true, invoice: { select: { number: true } } } }),
    ]);
    const entries: LedgerEntry[] = [
      ...invoices.map((i) => ({ date: i.invoiceDate, kind: "invoice" as const, id: i.id, number: i.number ?? "", projectName: name.get(i.projectId) ?? "", text: `Invoice, due ${longDay(i.dueDate)}`, debit: n(i.total), credit: 0 })),
      ...notes.map((c) => ({ date: c.noteDate, kind: "credit_note" as const, id: c.id, number: c.number, projectName: name.get(c.projectId) ?? "", text: `Credit note on ${c.invoice.number ?? "an invoice"}`, debit: 0, credit: n(c.total) })),
      ...receipts.flatMap((r) => [
        ...(n(r.amount) > 0 ? [{ date: r.receivedOn, kind: "receipt" as const, id: r.id, number: r.number, projectName: name.get(r.projectId) ?? "", text: `Payment received by ${METHOD[r.method] ?? r.method}${r.reference ? `, ${r.reference}` : ""}`, debit: 0, credit: n(r.amount) }] : []),
        ...(n(r.tds) > 0 ? [{ date: r.receivedOn, kind: "tds" as const, id: r.id, number: r.number, projectName: name.get(r.projectId) ?? "", text: "TDS deducted by the client", debit: 0, credit: n(r.tds) }] : []),
      ]),
    ];
    return {
      ...statementLedger(entries, from, to), key, from, to, today: f.today, projectId: q.projectId ?? null, client, projects,
      seller: { legalName: f.seller.legalName || f.firmName, address: f.seller.address, gstin: f.seller.gstin, phone: f.seller.phone ?? "", email: f.seller.email ?? "" },
    };
  });
}

// ── Reminders ───────────────────────────────────────────────────────────────────────────────────

/** Keeps the day a reminder was sent for each invoice. Only issued invoices that still ask for money. */
export async function recordReminder(ctx: AuthContext, body: unknown): Promise<{ sentOn: string; count: number }> {
  requireMoney(ctx);
  const { invoiceIds, channel } = parseReminder(body);
  return withAuthTx(ctx, async (tx) => {
    const f = await firmOf(tx, ctx.firmId);
    const found = await tx.invoice.findMany({ where: { firmId: ctx.firmId, id: { in: invoiceIds }, status: "issued" }, select: { id: true } });
    if (found.length !== invoiceIds.length) throw httpError("Invoice not found", 404);
    const balances = await invoiceBalances(tx, ctx.firmId, invoiceIds);
    if (invoiceIds.some((id) => (balances.get(id)?.balance ?? 0) <= 0)) throw httpError("One of these invoices is already paid", 409);
    await tx.invoiceReminder.createMany({ data: invoiceIds.map((invoiceId) => ({ firmId: ctx.firmId, invoiceId, sentOn: f.today, channel, createdById: ctx.userId })) });
    return { sentOn: f.today, count: invoiceIds.length };
  });
}

// ── For the Alert Centre ────────────────────────────────────────────────────────────────────────

/** Issued invoices past their due date that still ask for money. Admin and Accounts only (anybody else gets none); no amounts. */
export async function overdueInvoicesTx(tx: AuthTx, ctx: AuthContext, today: string) {
  if (!canInvoice(ctx.role)) return [];
  const rows = await tx.invoice.findMany({
    where: { firmId: ctx.firmId, status: "issued", dueDate: { lt: today } },
    select: { id: true, number: true, dueDate: true, projectId: true, project: { select: { name: true } } },
  });
  const balances = await invoiceBalances(tx, ctx.firmId, rows.map((r) => r.id));
  return rows.filter((r) => (balances.get(r.id)?.balance ?? 0) > 0)
    .map((r) => ({ id: r.id, number: r.number ?? "", dueDate: r.dueDate, projectId: r.projectId, projectName: r.project.name }));
}
