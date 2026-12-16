/**
 * Who owes what, client statements and payment reminders (docs/FIRM_BUSINESS_PLAN.md step 3c, owner decisions 2026-12-16): pure, so every
 * rule is unit-tested (test_collections.ts). Amounts are rupees with two decimals; sums are done in paise so they never drift.
 *  - Age counts from the due date: Not due yet, 1-30, 31-60, 61-90, over 90 days late.
 *  - A statement covers a client (all its projects, or one) between two days: opening balance, then each invoice, payment, TDS and credit note
 *    with the running balance. Positive = the client owes; negative = the firm holds the client's money (an advance).
 *  - A reminder is text for WhatsApp or email; the app opens it in the firm's own WhatsApp or mail program and sends nothing itself.
 */
import { inputError } from "./platform-firm-input";
import { parseDay, rupees } from "./billing";

const paise = (n: number) => Math.round(n * 100);
const rupee = (p: number) => p / 100;
const add = (...xs: number[]) => rupee(xs.reduce((s, x) => s + paise(x), 0));

/** Whole days from a to b (YYYY-MM-DD); negative when b is before a. */
export function daysBetween(a: string, b: string): number {
  const t = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((t(b) - t(a)) / 86_400_000);
}

// ── Age ────────────────────────────────────────────────────────────────────────────────────────

export const BUCKETS = { current: "Not due yet", d30: "1-30 days late", d60: "31-60 days late", d90: "61-90 days late", over90: "Over 90 days late" } as const;
export type Bucket = keyof typeof BUCKETS;
export const BUCKET_KEYS = Object.keys(BUCKETS) as Bucket[];
export type BucketTotals = Record<Bucket, number>;
export const emptyBuckets = (): BucketTotals => ({ current: 0, d30: 0, d60: 0, d90: 0, over90: 0 });

/** Days late (0 = not late yet, also on the due date itself). */
export const daysLate = (dueDate: string, today: string) => Math.max(0, daysBetween(dueDate, today));

export function bucketOf(dueDate: string, today: string): Bucket {
  const d = daysLate(dueDate, today);
  return d === 0 ? "current" : d <= 30 ? "d30" : d <= 60 ? "d60" : d <= 90 ? "d90" : "over90";
}

/** Adds each balance to its age column. */
export function ageTotals(rows: ReadonlyArray<{ dueDate: string; balance: number }>, today: string): BucketTotals {
  const out = emptyBuckets();
  for (const r of rows) { const b = bucketOf(r.dueDate, today); out[b] = add(out[b], r.balance); }
  return out;
}

/** Everything late (every column but "Not due yet"). */
export const overdueOf = (t: BucketTotals) => add(t.d30, t.d60, t.d90, t.over90);

// ── Statement ──────────────────────────────────────────────────────────────────────────────────

export type EntryKind = "invoice" | "credit_note" | "receipt" | "tds";
export interface LedgerEntry { date: string; kind: EntryKind; id: string; number: string; projectName: string; text: string; debit: number; credit: number }
export interface LedgerRow extends LedgerEntry { balance: number }
export interface Ledger { opening: number; rows: LedgerRow[]; debit: number; credit: number; closing: number }

/** Same day: the invoice first, then what lowers it (credit note, payment, its TDS). */
const ORDER: Record<EntryKind, number> = { invoice: 0, credit_note: 1, receipt: 2, tds: 3 };

/** Entries before `from` make the opening balance; entries from `from` to `to` are listed with the running balance; later ones are left out. */
export function statementLedger(entries: readonly LedgerEntry[], from: string, to: string): Ledger {
  const sorted = [...entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : ORDER[a.kind] - ORDER[b.kind] || (a.number < b.number ? -1 : a.number > b.number ? 1 : 0)));
  let bal = 0;
  for (const e of sorted) if (e.date < from) bal += paise(e.debit) - paise(e.credit);
  const opening = rupee(bal);
  let debit = 0, credit = 0;
  const rows: LedgerRow[] = [];
  for (const e of sorted) {
    if (e.date < from || e.date > to) continue;
    bal += paise(e.debit) - paise(e.credit);
    debit += paise(e.debit);
    credit += paise(e.credit);
    rows.push({ ...e, balance: rupee(bal) });
  }
  return { opening, rows, debit: rupee(debit), credit: rupee(credit), closing: rupee(bal) };
}

/** From and to of a statement: both optional; from = 1 April of the current financial year, to = today. */
export function statementRange(fromRaw: string | null, toRaw: string | null, today: string): { from: string; to: string } {
  const y = +today.slice(0, 4), m = +today.slice(5, 7);
  const from = fromRaw ? parseDay(fromRaw, "From") : `${m >= 4 ? y : y - 1}-04-01`;
  const to = toRaw ? parseDay(toRaw, "To") : today;
  if (from > to) throw inputError("From must be on or before To");
  return { from, to };
}

// ── Reminder ───────────────────────────────────────────────────────────────────────────────────

export const CHANNELS = { whatsapp: "WhatsApp", email: "Email", other: "Other" } as const;
export type Channel = keyof typeof CHANNELS;
export const MAX_REMINDER_INVOICES = 40;

export function parseReminder(body: unknown): { invoiceIds: string[]; channel: Channel } {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const channel = typeof b.channel === "string" && b.channel in CHANNELS ? (b.channel as Channel) : null;
  if (!channel) throw inputError("Say how the reminder was sent: WhatsApp, email or other");
  if (!Array.isArray(b.invoiceIds) || !b.invoiceIds.length) throw inputError("Choose at least one invoice");
  if (b.invoiceIds.length > MAX_REMINDER_INVOICES) throw inputError(`One reminder can cover up to ${MAX_REMINDER_INVOICES} invoices`);
  if (!b.invoiceIds.every((x) => typeof x === "string" && x.length > 0 && x.length <= 64)) throw inputError("Invalid request");
  return { invoiceIds: [...new Set(b.invoiceIds as string[])], channel };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "12 Dec 2026" from YYYY-MM-DD. */
export const longDay = (d: string) => `${+d.slice(8, 10)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;

export interface ReminderInvoice { number: string; invoiceDate: string; dueDate: string; balance: number }
export interface ReminderInput { clientName: string; firmName: string; invoices: readonly ReminderInvoice[]; paymentNote: string; today: string }

/** The same words for WhatsApp and email; email adds a subject line. */
export function reminderText(r: ReminderInput): { subject: string; body: string } {
  const total = add(...r.invoices.map((i) => i.balance));
  const late = r.invoices.some((i) => daysLate(i.dueDate, r.today) > 0);
  const lines = r.invoices.map((i) => {
    const d = daysLate(i.dueDate, r.today);
    const when = d > 0 ? `was due ${longDay(i.dueDate)} (${d} day${d === 1 ? "" : "s"} ago)` : `due ${longDay(i.dueDate)}`;
    return `- ${i.number} dated ${longDay(i.invoiceDate)}, ${when}: ${rupees(i.balance)}`;
  });
  const one = r.invoices.length === 1;
  const body = [
    `Dear ${r.clientName.trim() || "Sir/Madam"},`,
    "",
    `This is a ${late ? "gentle reminder" : "friendly note"} from ${r.firmName} about the following ${one ? "invoice" : "invoices"}:`,
    ...lines,
    "",
    `${one ? "Amount due" : "Total due"}: ${rupees(total)}`,
    ...(r.paymentNote.trim() ? ["", r.paymentNote.trim()] : []),
    "",
    "If you have already paid, please ignore this message, or send us the payment details so we can update our records.",
    "",
    "Thank you,",
    r.firmName,
  ].join("\n");
  const subject = one ? `Payment reminder: invoice ${r.invoices[0].number}` : `Payment reminder: ${r.invoices.length} invoices, ${rupees(total)} due`;
  return { subject, body };
}

/** wa.me needs the number with its country code and digits only. A 10-digit number is taken as Indian (+91). Null = no usable number. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  const raw = (phone ?? "").trim();
  let d = raw.replace(/\D/g, "");
  if (!raw.startsWith("+")) {
    if (d.startsWith("00")) d = d.slice(2);
    else if (d.length === 11 && d.startsWith("0")) d = `91${d.slice(1)}`;
    else if (d.length === 10) d = `91${d}`;
  }
  return d.length >= 11 && d.length <= 15 ? d : null;
}

export const whatsappLink = (phone: string, text: string) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
export const mailtoLink = (email: string, subject: string, body: string) =>
  `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
