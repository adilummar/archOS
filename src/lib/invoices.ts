/**
 * The firm's own invoices to its clients (docs/FIRM_BUSINESS_PLAN.md step 3a): checks and sums. Pure, so every rule is unit-tested
 * (test_invoices.ts). GST, numbers and the financial year come from billing.ts, which Super Admin billing uses too.
 */
import { inputError, parseText } from "./platform-firm-input";
import { GST_STATES, parseAmount, parseDay, parseGstin, parseState, taxOn, type Tax } from "./billing";
import { sumAmounts } from "./payments";

/** Admin and Accounts make, issue and cancel invoices; only an Admin changes how they look (number prefix, tax). */
export const canInvoice = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin" || role === "accounts";
export const canChangeInvoiceSettings = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin";

export const MAX_LINES = 40;
export type InvoiceStatus = "draft" | "issued" | "cancelled";

const asObject = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  return body as Record<string, unknown>;
};

// ── Settings ────────────────────────────────────────────────────────────────────────────────────

export interface InvoiceSettingsInput { prefix: string; sacCode: string; gstRate: number; dueDays: number; paymentNote: string; terms: string }

/** A suggestion for the number prefix: the first letters of the firm's name (Chandra Design Associates: CDA). */
export function suggestPrefix(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !["THE", "AND", "OF", "PVT", "LTD", "LLP"].includes(w));
  const letters = words.length > 1 ? words.map((w) => w[0]).join("") : (words[0] ?? "");
  return letters.slice(0, 4) || "INV";
}

export function parseInvoiceSettings(body: unknown): InvoiceSettingsInput {
  const b = asObject(body);
  const prefix = parseText(b.prefix, "Number prefix", 5, true).toUpperCase().replace(/\s/g, "");
  if (!/^[A-Z0-9]{1,5}$/.test(prefix)) throw inputError("The number prefix may use up to 5 letters and numbers, for example CDA");
  const sacCode = parseText(b.sacCode, "SAC code", 8, false).replace(/\s/g, "");
  if (sacCode && !/^\d{4,8}$/.test(sacCode)) throw inputError("The SAC code has 4 to 8 digits");
  const gstRate = typeof b.gstRate === "number" ? b.gstRate : Number(b.gstRate);
  if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 50) throw inputError("The GST rate must be a percentage from 0 to 50");
  const dueDays = typeof b.dueDays === "number" ? b.dueDays : Number(b.dueDays);
  if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) throw inputError("Payment is due within 0 to 365 days");
  return {
    prefix, sacCode, gstRate: Math.round(gstRate * 100) / 100, dueDays,
    paymentNote: parseText(b.paymentNote, "How to pay", 600, false),
    terms: parseText(b.terms, "Terms", 600, false),
  };
}

// ── A draft ─────────────────────────────────────────────────────────────────────────────────────

/** A line is a payment of the schedule, an approved expense charged to the client (step 5), or a free line. */
export interface LineInput { milestoneId: string | null; expenseId: string | null; description: string; amount: number }
export interface DraftInput {
  invoiceDate: string; dueDate: string; notes: string; version: string;
  buyer: { name: string; address: string; gstin: string; stateCode: string };
  lines: LineInput[];
}

/** The whole draft in one save. The amount of a scheduled payment is taken from the schedule, not from the request. */
export function parseDraft(body: unknown): DraftInput {
  const b = asObject(body);
  const invoiceDate = parseDay(b.invoiceDate, "Invoice date");
  const dueDate = parseDay(b.dueDate, "Due date");
  if (dueDate < invoiceDate) throw inputError("The due date cannot be before the invoice date");
  const buyer = asObject(b.buyer ?? {});
  const gstin = parseGstin(buyer.gstin, "The client's GSTIN");
  if (!Array.isArray(b.lines) || !b.lines.length) throw inputError("Add at least one line");
  if (b.lines.length > MAX_LINES) throw inputError(`An invoice can have up to ${MAX_LINES} lines`);
  const lines = b.lines.map((raw, i): LineInput => {
    const l = asObject(raw ?? {});
    const milestoneId = typeof l.milestoneId === "string" && l.milestoneId ? l.milestoneId : null;
    const expenseId = !milestoneId && typeof l.expenseId === "string" && l.expenseId ? l.expenseId : null;
    const description = parseText(l.description, `The description of line ${i + 1}`, 300, true);
    const linked = !!(milestoneId || expenseId);
    const amount = linked ? 0 : parseAmount(l.amount, `The amount of "${description}"`);
    if (!linked && amount <= 0) throw inputError(`Enter an amount for "${description}"`);
    return { milestoneId, expenseId, description, amount };
  });
  const ids = lines.flatMap((l) => l.milestoneId ?? []);
  if (new Set(ids).size !== ids.length) throw inputError("A payment can be on the invoice only once");
  const exp = lines.flatMap((l) => l.expenseId ?? []);
  if (new Set(exp).size !== exp.length) throw inputError("An expense can be on the invoice only once");
  return {
    invoiceDate, dueDate, notes: parseText(b.notes, "Notes", 600, false), version: typeof b.version === "string" ? b.version : "",
    buyer: {
      name: parseText(buyer.name, "The client's name", 160, true),
      address: parseText(buyer.address, "The client's address", 500, false),
      gstin, stateCode: parseState(buyer.stateCode, gstin, "The client's state"),
    },
    lines,
  };
}

export interface Totals extends Tax { taxable: number }

/** GST on the sum of the lines: CGST + SGST in the firm's own state, IGST to another state, nothing when the firm has no GSTIN. */
export function invoiceTotals(amounts: readonly number[], seller: { gstin: string; stateCode: string; gstRate: number }, buyerState: string): Totals {
  const taxable = sumAmounts(amounts);
  return { taxable, ...taxOn(taxable, seller, buyerState || seller.stateCode) };
}

/** What the firm still has to fill in before it can issue an invoice. Empty = ready. */
export function sellerProblems(s: { legalName: string; address: string; stateCode: string; gstin: string; prefix: string; sacCode: string }): string[] {
  const out: string[] = [];
  if (!s.legalName || !s.address || !s.stateCode) out.push("Fill in your Company Details in Settings (registered name, address and state)");
  if (!s.prefix) out.push("Choose the number prefix in the invoice settings");
  if (s.gstin && !s.sacCode) out.push("A GST invoice needs a SAC code in the invoice settings. Your accountant can tell you the right one");
  return out;
}

/**
 * Numbers follow the dates: an invoice cannot be dated before the last one issued in the same financial year, and not in the future.
 * Returns the problem, or "" when the date is fine.
 */
export function dateProblem(invoiceDate: string, today: string, lastIssuedDate: string | null): string {
  if (invoiceDate > today) return "The invoice date cannot be in the future";
  if (lastIssuedDate && invoiceDate < lastIssuedDate) return `The invoice date cannot be before your last invoice of this year, dated ${lastIssuedDate}`;
  return "";
}

/** "Tax Invoice" when the firm has a GSTIN, otherwise a plain invoice without tax. */
export const invoiceTitle = (sellerGstin: string): string => (sellerGstin ? "Tax Invoice" : "Invoice");
export const stateName = (code: string): string => (GST_STATES[code] ? `${GST_STATES[code]} (${code})` : "");

/** The seller as printed on an issued invoice, frozen at the moment of issue. */
export interface SellerSnapshot {
  legalName: string; address: string; stateCode: string; gstin: string; pan: string; email: string; phone: string;
  sacCode: string; paymentNote: string; terms: string;
}
