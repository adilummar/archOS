/**
 * Expenses, consultant payments, fixed costs and project profit (docs/FIRM_BUSINESS_PLAN.md step 5, owner decisions 2026-12-16): rules shared
 * by the server and the screens. Everybody enters their own expenses; Admin or Accounts approves them (never their own: an Admin's own are
 * approved when entered) and marks them paid back. Consultant payments and fixed costs: Admin and Accounts. Project profit and staff cost
 * (hours from task timers x today's cost rate in Settings): Admin only.
 */

export const canManageExpenses = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin" || role === "accounts";
export const canSeeProfit = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin";
const isAdminRole = (role: string) => role === "admin" || role === "super_admin";

export const EXPENSE_CATEGORIES = { travel: "Travel", site_visit: "Site visit", printing: "Printing", materials: "Materials and samples", food: "Food", other: "Other" } as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;
export const FIXED_COST_CATEGORIES = { rent: "Rent", software: "Software", utilities: "Electricity, internet, phone", salaries: "Salaries", other: "Other" } as const;
export type FixedCostCategory = keyof typeof FIXED_COST_CATEGORIES;
export type ExpenseStatus = "submitted" | "approved" | "rejected";
export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = { submitted: "Waiting for approval", approved: "Approved", rejected: "Rejected" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 422 });
export const round2 = (n: number) => Math.round(n * 100) / 100;
/** Adds rupee amounts in paise, so 0.1 + 0.2 stays 0.3. */
export const sumMoney = (xs: readonly number[]): number => Math.round(xs.reduce((a, x) => a + Math.round(x * 100), 0)) / 100;

function text(v: unknown, name: string, max: number, required = false): string {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw bad(`${name} must be text`);
  const s = v.trim();
  if (required && !s) throw bad(`Enter ${name.toLowerCase()}`);
  if (s.length > max) throw bad(`${name} is too long (at most ${max} characters)`);
  return s;
}
function amount(v: unknown, name = "The amount"): number {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "").trim());
  if (v === "" || v === null || v === undefined || !Number.isFinite(n) || n <= 0) throw bad(`${name} must be more than 0`);
  if (n > 1e9) throw bad(`${name} is too large`);
  return round2(n);
}
/** A real day, not after today. */
export function pastDay(v: unknown, name: string, today: string): string {
  if (typeof v !== "string" || !DAY.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw bad(`Choose ${name}`);
  if (v > today) throw bad(`${name[0].toUpperCase()}${name.slice(1)} cannot be in the future`);
  return v;
}
export function parseMonth(v: unknown): string {
  if (typeof v !== "string" || !MONTH.test(v)) throw bad("Choose a month");
  return v;
}

export interface ExpenseInput {
  projectId: string | null; category: ExpenseCategory; spentOn: string; amount: number; note: string; chargeToClient: boolean; reimburse: boolean;
}
/** Only Admin and Accounts may record an expense the firm paid directly (nothing to pay back). */
export function parseExpense(body: unknown, today: string, role: string): ExpenseInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const projectId = typeof b.projectId === "string" && b.projectId ? b.projectId : null;
  if (typeof b.category !== "string" || !(b.category in EXPENSE_CATEGORIES)) throw bad("Choose what the money was for");
  const chargeToClient = b.chargeToClient === true;
  if (chargeToClient && !projectId) throw bad("Choose the project to charge the client for it");
  const reimburse = canManageExpenses(role) ? b.reimburse !== false : true;
  return {
    projectId, category: b.category as ExpenseCategory, spentOn: pastDay(b.spentOn, "the day it was spent", today), amount: amount(b.amount),
    note: text(b.note, "Note", 300), chargeToClient, reimburse,
  };
}
/** An Admin's own expense is approved when entered; everybody else's waits for somebody else. */
export const approvedOnEntry = (role: string): boolean => isAdminRole(role);

export function parseReview(body: unknown): { approve: boolean; reason: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.approve === true) return { approve: true, reason: "" };
  if (b.approve !== false) throw bad("Approve or reject");
  return { approve: false, reason: text(b.reason, "The reason", 300, true) };
}
export function parsePaidBack(body: unknown, today: string): { paidBackOn: string; note: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  return { paidBackOn: pastDay(b.paidBackOn, "the day it was paid back", today), note: text(b.note, "Note", 300) };
}
export function parseConsultantPayment(body: unknown, today: string): { contractorId: string | null; payee: string; paidOn: string; amount: number; note: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  return {
    contractorId: typeof b.contractorId === "string" && b.contractorId ? b.contractorId : null, payee: text(b.payee, "Paid to", 120, true),
    paidOn: pastDay(b.paidOn, "the day it was paid", today), amount: amount(b.amount), note: text(b.note, "Note", 300),
  };
}
export function parseFirmCost(body: unknown): { month: string; category: FixedCostCategory; amount: number; note: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.category !== "string" || !(b.category in FIXED_COST_CATEGORIES)) throw bad("Choose the kind of cost");
  return { month: parseMonth(b.month), category: b.category as FixedCostCategory, amount: amount(b.amount), note: text(b.note, "Note", 300) };
}

/** Hours worked x cost rate, per person, and the project's profit on what was billed so far. */
export interface StaffCost { userId: string; name: string; hours: number; rate: number; cost: number }
export function staffCosts(rows: ReadonlyArray<{ userId: string; name: string; seconds: number; rate: number }>): StaffCost[] {
  return rows
    .map((r) => { const hours = round2(r.seconds / 3600); return { userId: r.userId, name: r.name, hours, rate: round2(r.rate), cost: round2((r.seconds / 3600) * r.rate) }; })
    .filter((r) => r.hours > 0)
    .sort((a, b) => b.cost - a.cost || b.hours - a.hours);
}
export interface Profit { costs: number; profit: number; margin: number | null }
export function profitOf(income: number, costs: readonly number[]): Profit {
  const total = sumMoney(costs);
  const profit = round2(income - total);
  return { costs: total, profit, margin: income > 0 ? Math.round((profit / income) * 1000) / 10 : null };
}
export const monthOf = (day: string) => day.slice(0, 7);
