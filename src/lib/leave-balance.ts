/**
 * Leave balances: the ONE formula every screen uses (Me tab, Leave balances tab, request form, approval panel, staff list).
 * Pure: no database, no clock. Plan: docs/ME_TAB_PLAN.md ("Leave system design").
 *
 *   left = allowed + carried forward + extra − taken        (pending is shown separately, never subtracted from "left")
 *
 * - allowed: the person's allowance for that leave year when Admin set one, else the type's days per year.
 * - carried forward: what was left in the previous leave year, capped at the type's carry-forward limit, never below 0,
 *   and never from a year before the type's policy existed (startYear).
 * - extra: the sum of extra-leave entries (+ given, − taken back) for that year.
 * - taken: approved days counted in that leave year (half day = 0.5).
 * A type with no yearly limit (yearlyDays null) only counts days taken.
 */

export interface LeaveTypeRule {
  code: string;
  name: string;
  /** Days per leave year; null = no limit (only counted). */
  yearlyDays: number | null;
  /** Unused days that move to the next leave year, at most. 0 = they lapse. */
  carryForwardMax: number;
  /** First leave year this policy applies to: nothing is carried forward from before it. */
  startYear: number;
}

/** Days of one person, one type, one leave year (approved, pending, allowance or extra-leave entry). */
export interface LeaveDays {
  typeCode: string;
  year: number;
  days: number;
}

export interface LeaveBalanceRow {
  code: string;
  name: string;
  limited: boolean;
  /** null when the type has no limit. */
  allowed: number | null;
  carried: number;
  extra: number;
  taken: number;
  pending: number;
  /** null when the type has no limit. May be negative (more taken than allowed). */
  left: number | null;
}

export interface BalanceInput {
  year: number;
  types: LeaveTypeRule[];
  /** Admin-set allowances of this person (any years). */
  allowances: LeaveDays[];
  /** Extra-leave entries of this person (any years). */
  adjustments: LeaveDays[];
  /** Approved days of this person, already split per leave year (see splitRequestByYear). */
  taken: LeaveDays[];
  /** Pending days of this person, split per leave year. */
  pending: LeaveDays[];
}

/** Half-day precision, without floating-point dust (0.1 + 0.2 style). */
export const roundHalf = (n: number) => Math.round(n * 2) / 2;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Clamp a stored month setting to 1..12 (bad data falls back to January). */
export function normalizeStartMonth(m: unknown): number {
  const n = Number(m);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 1;
}

/** The leave year a firm-local date (YYYY-MM-DD) belongs to, named by the calendar year it starts in. */
export function leaveYearOf(date: string, startMonth: number): number {
  const sm = normalizeStartMonth(startMonth);
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m >= sm ? y : y - 1;
}

/** First and last day (YYYY-MM-DD) of a leave year. */
export function leaveYearRange(year: number, startMonth: number): { start: string; end: string } {
  const sm = normalizeStartMonth(startMonth);
  const start = `${year}-${pad2(sm)}-01`;
  const next = new Date(Date.UTC(year + 1, sm - 1, 1));
  next.setUTCDate(0); // last day of the previous month
  return { start, end: next.toISOString().slice(0, 10) };
}

/** "2026" for a January year, "2026-27" for any other start month. */
export function leaveYearLabel(year: number, startMonth: number): string {
  return normalizeStartMonth(startMonth) === 1 ? String(year) : `${year}-${pad2((year + 1) % 100)}`;
}

/** Days a request takes: a half-day request is 0.5 whatever `days` says. */
export function requestDays(r: { days: number; halfDay?: string | null }): number {
  return r.halfDay ? 0.5 : Math.max(0, Number(r.days) || 0);
}

const addDay = (d: string, n: number) => {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/**
 * The days of one request per leave year. A request inside one leave year keeps its stored day count. A request that crosses
 * into the next leave year is split at the boundary: each part but the last is counted with `countWorkingDays` (the firm
 * calendar), the last part gets the rest of the stored count, so the parts always add up to what the request says.
 */
export function splitRequestByYear(
  r: { startDate: string; endDate: string; days: number; halfDay?: string | null },
  startMonth: number,
  countWorkingDays: (from: string, to: string) => number,
): Array<{ year: number; days: number }> {
  const total = requestDays(r);
  const first = leaveYearOf(r.startDate, startMonth);
  const last = leaveYearOf(r.endDate, startMonth);
  if (r.halfDay || last <= first) return [{ year: first, days: total }];
  const parts: Array<{ year: number; days: number }> = [];
  let used = 0;
  let from = r.startDate;
  for (let y = first; y <= last; y++) {
    if (y === last) {
      parts.push({ year: y, days: roundHalf(Math.max(0, total - used)) });
      break;
    }
    const to = leaveYearRange(y, startMonth).end;
    const d = Math.min(Math.max(0, countWorkingDays(from, to)), Math.max(0, total - used));
    parts.push({ year: y, days: d });
    used += d;
    from = addDay(to, 1);
  }
  return parts.filter((p) => p.days > 0);
}

const sumFor = (rows: LeaveDays[], code: string, year: number) =>
  roundHalf(rows.filter((r) => r.typeCode === code && r.year === year).reduce((s, r) => s + (Number(r.days) || 0), 0));

/** Allowed days for a type and year: the person's allowance if Admin set one (latest wins), else the type's number. */
function allowedFor(type: LeaveTypeRule, year: number, allowances: LeaveDays[]): number | null {
  if (type.yearlyDays === null) return null;
  const own = allowances.filter((a) => a.typeCode === type.code && a.year === year);
  return own.length ? roundHalf(Number(own[own.length - 1].days) || 0) : roundHalf(type.yearlyDays);
}

/** One type, one year: allowed / carried / extra / taken / left (left null for a type with no limit). */
function rowFor(type: LeaveTypeRule, year: number, input: Omit<BalanceInput, "year" | "types">, depth = 0): LeaveBalanceRow {
  const allowed = allowedFor(type, year, input.allowances);
  const extra = sumFor(input.adjustments, type.code, year);
  const taken = sumFor(input.taken, type.code, year);
  const pending = sumFor(input.pending, type.code, year);
  let carried = 0;
  // depth guard: a corrupt startYear far in the past must not recurse for centuries
  if (allowed !== null && type.carryForwardMax > 0 && year > type.startYear && depth < 50) {
    const prev = rowFor(type, year - 1, input, depth + 1);
    carried = roundHalf(Math.min(type.carryForwardMax, Math.max(0, prev.left ?? 0)));
  }
  const left = allowed === null ? null : roundHalf(allowed + carried + extra - taken);
  return { code: type.code, name: type.name, limited: allowed !== null, allowed, carried, extra, taken, pending, left };
}

/** Every type's balance for one person and one leave year, in the order the types are given. */
export function computeBalances(input: BalanceInput): LeaveBalanceRow[] {
  const { year, types, ...rest } = input;
  return types.map((t) => rowFor(t, year, rest));
}

/**
 * Would a new request of `days` go over what is left? Days already awaiting approval count too, so two pending requests
 * cannot each use the same days. A type with no limit is never over. For an approver looking at a request that is itself
 * pending, pass `alreadyPending` so its days are not counted twice.
 */
export function checkAgainstBalance(row: LeaveBalanceRow | undefined, days: number, alreadyPending = false): { over: boolean; leftAfter: number | null } {
  if (!row || !row.limited || row.left === null) return { over: false, leftAfter: null };
  const leftAfter = roundHalf(row.left - row.pending - (alreadyPending ? 0 : days));
  return { over: leftAfter < 0, leftAfter };
}
