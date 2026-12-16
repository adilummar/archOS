/**
 * Leave policy, balances, allowances and extra leave (docs/ME_TAB_PLAN.md, "Leave system design", step 2).
 * Every balance shown anywhere comes from `balancesForUsersTx`, which feeds the one pure formula in src/lib/leave-balance.ts.
 *
 * Who may do what:
 *  - read the policy (types, half days ...): everybody in the firm (the request form needs it)
 *  - change the policy, change a person's allowance: Admin
 *  - give or take back extra leave: Admin; a Team Lead too for their own team (not themselves) when the firm chose 'admin_and_lead'
 *  - see balances: Admin everybody; Team Lead themselves + their team; Staff and Accounts only themselves
 */
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import type { AuthContext } from "./auth.service";
import { httpError } from "./event.service";
import { leaveVisibleUserIdsTx } from "./leave.service";
import { calculateWorkingDays, type FirmCalendar } from "@/lib/working-days";
import { getTodayInTimezone } from "@/lib/timezone";
import {
  computeBalances, leaveYearLabel, leaveYearOf, leaveYearRange, normalizeStartMonth, roundHalf, splitRequestByYear,
  type LeaveBalanceRow, type LeaveDays, type LeaveTypeRule,
} from "@/lib/leave-balance";

export const OVER_BALANCE_CHOICES = ["warn", "block"] as const;
export const GRANT_BY_CHOICES = ["admin", "admin_and_lead"] as const;
const MAX_TYPES = 12;

export interface LeaveTypeView extends LeaveTypeRule {
  id: string | null;
  sortOrder: number;
  active: boolean;
}

export interface LeavePolicy {
  leaveYearStartMonth: number;
  allowHalfDayLeave: boolean;
  leaveOverBalance: "warn" | "block";
  leaveGrantBy: "admin" | "admin_and_lead";
  /** Every type, active or not, in order. */
  types: LeaveTypeView[];
  /** The leave year today is in (firm calendar). */
  currentYear: number;
  currentYearLabel: string;
  timezone: string;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The five types every firm starts with: Annual = the firm's yearly quota, the rest no limit. Same as the migration's seed. */
function defaultTypes(annualQuota: number, startYear: number): LeaveTypeView[] {
  return [
    ["annual", "Annual", annualQuota],
    ["casual", "Casual", null],
    ["sick", "Sick", null],
    ["unpaid", "Unpaid", null],
    ["other", "Other", null],
  ].map(([code, name, days], i) => ({
    id: null, code: code as string, name: name as string, yearlyDays: days as number | null, carryForwardMax: 0, startYear, sortOrder: i + 1, active: true,
  }));
}

/** Seed the default types for a new firm (called inside firm creation). Safe to call twice. */
export async function seedLeaveTypesTx(tx: Pick<AuthTx, "leaveType">, firmId: string, annualQuota = 21, timezone = "Asia/Kolkata") {
  const year = Number(getTodayInTimezone(timezone).slice(0, 4));
  await tx.leaveType.createMany({
    data: defaultTypes(annualQuota, year).map((t) => ({ code: t.code, name: t.name, yearlyDays: t.yearlyDays, carryForwardMax: t.carryForwardMax, startYear: t.startYear, sortOrder: t.sortOrder, active: t.active, firmId })),
    skipDuplicates: true,
  });
}

export async function loadPolicyTx(tx: AuthTx, firmId: string): Promise<LeavePolicy> {
  const [firm, rows] = await Promise.all([
    tx.firm.findUnique({
      where: { id: firmId },
      select: { timezone: true, annualLeaveQuota: true, leaveYearStartMonth: true, allowHalfDayLeave: true, leaveOverBalance: true, leaveGrantBy: true },
    }),
    tx.leaveType.findMany({ where: { firmId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
  ]);
  if (!firm) throw httpError("Firm not found", 404);
  const timezone = firm.timezone || "Asia/Kolkata";
  const startMonth = normalizeStartMonth(firm.leaveYearStartMonth);
  const currentYear = leaveYearOf(getTodayInTimezone(timezone), startMonth);
  // A firm created by a path that did not seed its types still works: the defaults apply until Admin saves the policy.
  const types: LeaveTypeView[] = rows.length
    ? rows.map((t) => ({
        id: t.id, code: t.code, name: t.name, yearlyDays: num(t.yearlyDays), carryForwardMax: Number(t.carryForwardMax) || 0,
        startYear: t.startYear, sortOrder: t.sortOrder, active: t.active,
      }))
    : defaultTypes(firm.annualLeaveQuota ?? 21, currentYear);
  return {
    leaveYearStartMonth: startMonth,
    allowHalfDayLeave: firm.allowHalfDayLeave !== false,
    leaveOverBalance: firm.leaveOverBalance === "block" ? "block" : "warn",
    leaveGrantBy: firm.leaveGrantBy === "admin_and_lead" ? "admin_and_lead" : "admin",
    types,
    currentYear,
    currentYearLabel: leaveYearLabel(currentYear, startMonth),
    timezone,
  };
}

export async function loadCalendarTx(tx: AuthTx, firmId: string): Promise<FirmCalendar> {
  const [firm, holidays] = await Promise.all([
    tx.firm.findUnique({ where: { id: firmId }, select: { workweekDays: true, saturdayPolicy: true, timezone: true } }),
    tx.firmHoliday.findMany({ where: { firmId }, select: { date: true, name: true, isRecurring: true } }),
  ]);
  return {
    workweekDays: firm?.workweekDays?.length ? firm.workweekDays : [1, 2, 3, 4, 5],
    saturdayPolicy: firm?.saturdayPolicy || "all_off",
    holidays: holidays.map((h) => ({ date: h.date, name: h.name, isRecurring: Boolean(h.isRecurring) })),
    timezone: firm?.timezone || "Asia/Kolkata",
  };
}

/**
 * Balances of several people for one leave year: every type of the policy (active or not, so old leave still shows), with
 * carried-forward days worked out from earlier years. `excludeRequestId` leaves one request out (an approver's own check).
 */
export async function balancesForUsersTx(
  tx: AuthTx, firmId: string, userIds: string[], year: number,
  opts: { policy?: LeavePolicy; calendar?: FirmCalendar } = {},
): Promise<Map<string, LeaveBalanceRow[]>> {
  const out = new Map<string, LeaveBalanceRow[]>();
  if (!userIds.length) return out;
  const policy = opts.policy ?? (await loadPolicyTx(tx, firmId));
  const calendar = opts.calendar ?? (await loadCalendarTx(tx, firmId));
  const sm = policy.leaveYearStartMonth;
  // carry forward may look back to the oldest type's first policy year
  const fromYear = Math.min(year, ...policy.types.map((t) => (t.carryForwardMax > 0 ? Math.max(t.startYear, year - 50) : year)));
  const from = leaveYearRange(fromYear, sm).start;
  const to = leaveYearRange(year, sm).end;
  const [requests, allowances, adjustments] = await Promise.all([
    tx.leaveRequest.findMany({
      where: { firmId, userId: { in: userIds }, status: { in: ["approved", "pending"] }, endDate: { gte: from }, startDate: { lte: to } },
      select: { userId: true, type: true, startDate: true, endDate: true, days: true, halfDay: true, status: true },
    }),
    tx.leaveAllowance.findMany({
      where: { firmId, userId: { in: userIds }, year: { gte: fromYear, lte: year } },
      orderBy: { createdAt: "asc" },
      select: { userId: true, typeCode: true, year: true, days: true },
    }),
    tx.leaveAdjustment.findMany({
      where: { firmId, userId: { in: userIds }, year: { gte: fromYear, lte: year } },
      select: { userId: true, typeCode: true, year: true, days: true },
    }),
  ]);
  const count = (a: string, b: string) => calculateWorkingDays(a, b, calendar);
  const per = new Map<string, { taken: LeaveDays[]; pending: LeaveDays[]; allowances: LeaveDays[]; adjustments: LeaveDays[] }>();
  const bucket = (u: string) => {
    let b = per.get(u);
    if (!b) per.set(u, (b = { taken: [], pending: [], allowances: [], adjustments: [] }));
    return b;
  };
  for (const r of requests) {
    const list = r.status === "approved" ? bucket(r.userId).taken : bucket(r.userId).pending;
    for (const part of splitRequestByYear(r, sm, count)) list.push({ typeCode: r.type, year: part.year, days: part.days });
  }
  for (const a of allowances) bucket(a.userId).allowances.push({ typeCode: a.typeCode, year: a.year, days: Number(a.days) });
  for (const a of adjustments) bucket(a.userId).adjustments.push({ typeCode: a.typeCode, year: a.year, days: Number(a.days) });
  for (const u of userIds) {
    const b = per.get(u) ?? { taken: [], pending: [], allowances: [], adjustments: [] };
    out.set(u, computeBalances({ year, types: policy.types, ...b }));
  }
  return out;
}

/** The parts of a request (per leave year) with the balance check for each. `alreadyCounted` = the request is itself pending. */
export async function checkRequestAgainstBalanceTx(
  tx: AuthTx, firmId: string, userId: string,
  req: { type: string; startDate: string; endDate: string; days: number; halfDay?: string | null },
  alreadyCounted: boolean,
): Promise<{ over: boolean; parts: Array<{ year: number; yearLabel: string; days: number; typeName: string; limited: boolean; left: number | null; leftAfter: number | null; over: boolean }> }> {
  const policy = await loadPolicyTx(tx, firmId);
  const calendar = await loadCalendarTx(tx, firmId);
  const parts = splitRequestByYear(req, policy.leaveYearStartMonth, (a, b) => calculateWorkingDays(a, b, calendar));
  const result = [];
  for (const p of parts) {
    const row = (await balancesForUsersTx(tx, firmId, [userId], p.year, { policy, calendar })).get(userId)?.find((r) => r.code === req.type);
    const limited = Boolean(row?.limited && row.left !== null);
    // A new request must fit beside the days already waiting for approval; an approver checks only this request's days
    // against what is left (the other pending requests get their own check when they are approved).
    const leftAfter = limited ? roundHalf((row!.left as number) - (alreadyCounted ? 0 : row!.pending) - p.days) : null;
    result.push({
      year: p.year, yearLabel: leaveYearLabel(p.year, policy.leaveYearStartMonth), days: p.days,
      typeName: row?.name ?? req.type, limited, left: limited ? row!.left : null, leftAfter, over: leftAfter !== null && leftAfter < 0,
    });
  }
  return { over: result.some((r) => r.over), parts: result };
}

// ─── Policy ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function getLeavePolicy(ctx: AuthContext): Promise<LeavePolicy> {
  return withAuthTx(ctx, (tx) => loadPolicyTx(tx, ctx.firmId));
}

export interface LeavePolicyInput {
  leaveYearStartMonth?: unknown;
  allowHalfDayLeave?: unknown;
  leaveOverBalance?: unknown;
  leaveGrantBy?: unknown;
  types?: Array<{ code?: unknown; name?: unknown; yearlyDays?: unknown; carryForwardMax?: unknown; active?: unknown }>;
}

const halfDays = (v: unknown, label: string, min: number, max: number): number => {
  const n = Number(v);
  if (v === "" || v === null || v === undefined || !Number.isFinite(n) || n < min || n > max || roundHalf(n) !== n) {
    throw httpError(`${label} must be a number from ${min} to ${max}, in whole or half days`, 422);
  }
  return n;
};

function codeFromName(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^[^a-z]+/, "").slice(0, 20) || "leave";
  let code = base;
  for (let i = 2; taken.has(code); i++) code = `${base.slice(0, 20)}_${i}`;
  return code;
}

/** Admin saves the leave policy. Types are never deleted (old requests keep their type): switch one off instead. */
export async function updateLeavePolicy(ctx: AuthContext, input: LeavePolicyInput): Promise<LeavePolicy> {
  if (ctx.role !== "admin") throw httpError("Only an Admin can change the leave policy", 403);
  const data: Record<string, unknown> = {};
  if (input.leaveYearStartMonth !== undefined) {
    const m = Number(input.leaveYearStartMonth);
    if (!Number.isInteger(m) || m < 1 || m > 12) throw httpError("Choose the month the leave year starts in", 422);
    data.leaveYearStartMonth = m;
  }
  if (input.allowHalfDayLeave !== undefined) data.allowHalfDayLeave = input.allowHalfDayLeave === true;
  if (input.leaveOverBalance !== undefined) {
    if (!(OVER_BALANCE_CHOICES as readonly unknown[]).includes(input.leaveOverBalance)) throw httpError("Choose what happens when someone asks for more than they have left", 422);
    data.leaveOverBalance = input.leaveOverBalance;
  }
  if (input.leaveGrantBy !== undefined) {
    if (!(GRANT_BY_CHOICES as readonly unknown[]).includes(input.leaveGrantBy)) throw httpError("Choose who can give extra leave", 422);
    data.leaveGrantBy = input.leaveGrantBy;
  }

  return withAuthTx(ctx, async (tx) => {
    const before = await loadPolicyTx(tx, ctx.firmId);
    const changes: string[] = [];
    if (Array.isArray(input.types)) {
      if (input.types.length > MAX_TYPES) throw httpError(`At most ${MAX_TYPES} leave types`, 422);
      const existing = new Map(before.types.map((t) => [t.code, t]));
      const taken = new Set(before.types.map((t) => t.code));
      const names = new Set<string>();
      const next: LeaveTypeView[] = [];
      input.types.forEach((t, i) => {
        const name = String(t?.name ?? "").trim();
        if (!name || name.length > 40) throw httpError("Each leave type needs a name (up to 40 letters)", 422);
        if (names.has(name.toLowerCase())) throw httpError(`Two leave types are called "${name}"`, 422);
        names.add(name.toLowerCase());
        const limited = !(t?.yearlyDays === null || t?.yearlyDays === "" || t?.yearlyDays === undefined);
        const yearlyDays = limited ? halfDays(t.yearlyDays, `Days per year for ${name}`, 0, 366) : null;
        const carryForwardMax = limited && t?.carryForwardMax !== undefined && t?.carryForwardMax !== "" && t?.carryForwardMax !== null
          ? halfDays(t.carryForwardMax, `Carry forward for ${name}`, 0, 366) : 0;
        const code = typeof t?.code === "string" && existing.has(t.code) ? t.code : codeFromName(name, taken);
        taken.add(code);
        const old = existing.get(code);
        next.push({
          id: old?.id ?? null, code, name, yearlyDays, carryForwardMax, active: t?.active !== false, sortOrder: i + 1,
          startYear: old?.startYear ?? before.currentYear,
        });
      });
      // A type left out of the list is kept as it is (never deleted), after the listed ones.
      for (const old of before.types) if (!next.some((n) => n.code === old.code)) next.push({ ...old, sortOrder: next.length + 1 });
      if (!next.some((t) => t.active)) throw httpError("Keep at least one leave type switched on", 422);
      for (const t of next) {
        const old = existing.get(t.code);
        const row = { name: t.name, yearlyDays: t.yearlyDays, carryForwardMax: t.carryForwardMax, active: t.active, sortOrder: t.sortOrder };
        if (old?.id) {
          await tx.leaveType.update({ where: { id: old.id }, data: row });
          if (old.name !== t.name || old.yearlyDays !== t.yearlyDays || old.carryForwardMax !== t.carryForwardMax || old.active !== t.active) {
            changes.push(`${t.name}: ${t.yearlyDays ?? "no limit"} days/year, carry ${t.carryForwardMax}${t.active ? "" : ", off"}`);
          }
        } else {
          await tx.leaveType.upsert({
            where: { firmId_code: { firmId: ctx.firmId, code: t.code } },
            create: { ...row, firmId: ctx.firmId, code: t.code, startYear: t.startYear },
            update: row,
          });
          if (!old) changes.push(`added ${t.name}`);
        }
      }
      // The older single "annual entitlement" number follows the Annual type, for anything that still reads it.
      const annual = next.find((t) => t.code === "annual");
      if (annual?.yearlyDays !== null && annual?.yearlyDays !== undefined) data.annualLeaveQuota = Math.round(annual.yearlyDays);
    }
    if (Object.keys(data).length) {
      await tx.firm.update({ where: { id: ctx.firmId }, data });
      for (const k of ["leaveYearStartMonth", "allowHalfDayLeave", "leaveOverBalance", "leaveGrantBy"] as const) {
        if (data[k] !== undefined && data[k] !== before[k]) changes.push(`${k} = ${data[k]}`);
      }
    }
    if (changes.length) {
      await tx.activityLog.create({
        data: { firmId: ctx.firmId, userId: ctx.userId, entity: "leave_policy", entityId: ctx.firmId, action: "updated", description: `Leave policy changed: ${changes.join("; ")}`.slice(0, 1000) },
      });
    }
    return loadPolicyTx(tx, ctx.firmId);
  });
}

// ─── Balances ────────────────────────────────────────────────────────────────────────────────────────────────────────

const PERSON_SELECT = { id: true, name: true, role: true, designation: true, avatarInitials: true, avatarColor: true, status: true } as const;

async function visiblePeopleTx(tx: AuthTx, ctx: AuthContext) {
  const ids = await leaveVisibleUserIdsTx(tx, ctx);
  return tx.user.findMany({
    where: {
      firmId: ctx.firmId,
      status: "active",
      // Admin does not take leave in the app (they decide it), so they are not listed; everybody else is.
      ...(ids === null ? { role: { not: "admin" } } : { id: { in: ids } }),
    },
    select: PERSON_SELECT,
    orderBy: { name: "asc" },
  });
}

function parseYear(v: unknown, fallback: number): number {
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 2000 || n > 2200) throw httpError("Unknown leave year", 422);
  return n;
}

/** The Leave balances table: each visible person, each type, for one leave year. */
export async function getLeaveBalances(ctx: AuthContext, opts: { year?: unknown } = {}) {
  return withAuthTx(ctx, async (tx) => {
    const policy = await loadPolicyTx(tx, ctx.firmId);
    const year = parseYear(opts.year, policy.currentYear);
    const people = await visiblePeopleTx(tx, ctx);
    const balances = await balancesForUsersTx(tx, ctx.firmId, people.map((p) => p.id), year, { policy });
    return {
      year,
      yearLabel: leaveYearLabel(year, policy.leaveYearStartMonth),
      policy,
      canGrant: canGrantRole(ctx, policy),
      canSetAllowance: ctx.role === "admin",
      people: people.map((p) => ({ user: p, rows: balances.get(p.id) ?? [] })),
    };
  });
}

async function assertCanSeeTx(tx: AuthTx, ctx: AuthContext, userId: string) {
  const ids = await leaveVisibleUserIdsTx(tx, ctx);
  const user = await tx.user.findFirst({ where: { id: userId, firmId: ctx.firmId }, select: PERSON_SELECT });
  if (!user || (ids !== null && !ids.includes(userId))) throw httpError("Person not found", 404);
  return user;
}

/** One person's balances plus the history behind them (allowances and extra-leave entries) for one leave year. */
export async function getPersonLeave(ctx: AuthContext, userId: string, opts: { year?: unknown } = {}) {
  return withAuthTx(ctx, async (tx) => {
    const user = await assertCanSeeTx(tx, ctx, userId);
    const policy = await loadPolicyTx(tx, ctx.firmId);
    const year = parseYear(opts.year, policy.currentYear);
    const [rows, allowances, adjustments] = await Promise.all([
      balancesForUsersTx(tx, ctx.firmId, [userId], year, { policy }).then((m) => m.get(userId) ?? []),
      tx.leaveAllowance.findMany({
        where: { firmId: ctx.firmId, userId, year }, orderBy: { createdAt: "desc" },
        select: { id: true, typeCode: true, year: true, days: true, createdAt: true, setBy: { select: { id: true, name: true } } },
      }),
      tx.leaveAdjustment.findMany({
        where: { firmId: ctx.firmId, userId, year }, orderBy: { createdAt: "desc" },
        select: { id: true, typeCode: true, year: true, days: true, reason: true, createdAt: true, givenBy: { select: { id: true, name: true } } },
      }),
    ]);
    return {
      user, year, yearLabel: leaveYearLabel(year, policy.leaveYearStartMonth), policy, rows,
      allowances: allowances.map((a) => ({ ...a, days: Number(a.days) })),
      adjustments: adjustments.map((a) => ({ ...a, days: Number(a.days) })),
      canGrant: canGrantRole(ctx, policy) && userId !== ctx.userId,
      canSetAllowance: ctx.role === "admin",
    };
  });
}

// ─── Allowance and extra leave ───────────────────────────────────────────────────────────────────────────────────────

function canGrantRole(ctx: AuthContext, policy: LeavePolicy) {
  return ctx.role === "admin" || (ctx.role === "team_lead" && policy.leaveGrantBy === "admin_and_lead");
}

function limitedType(policy: LeavePolicy, code: unknown) {
  const t = policy.types.find((x) => x.code === code);
  if (!t) throw httpError("Unknown leave type", 422);
  if (t.yearlyDays === null) throw httpError(`${t.name} has no yearly limit, so there is no balance to change. Set days per year in Settings first`, 422);
  return t;
}

/** Admin sets one person's allowance for one type and leave year (e.g. a mid-year joiner). The latest number wins; history is kept. */
export async function setAllowance(ctx: AuthContext, input: { userId?: unknown; typeCode?: unknown; year?: unknown; days?: unknown }) {
  if (ctx.role !== "admin") throw httpError("Only an Admin can change a leave allowance", 403);
  const days = halfDays(input.days, "Allowed days", 0, 366);
  return withAuthTx(ctx, async (tx) => {
    const user = await assertCanSeeTx(tx, ctx, String(input.userId ?? ""));
    const policy = await loadPolicyTx(tx, ctx.firmId);
    const type = limitedType(policy, input.typeCode);
    const year = parseYear(input.year, policy.currentYear);
    const row = await tx.leaveAllowance.create({ data: { firmId: ctx.firmId, userId: user.id, typeCode: type.code, year, days, setById: ctx.userId } });
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId, userId: ctx.userId, entity: "leave_allowance", entityId: row.id, action: "updated",
        description: `${type.name} allowance for ${user.name} in ${leaveYearLabel(year, policy.leaveYearStartMonth)} set to ${days} day(s)`,
        metadata: { targetUserId: user.id, typeCode: type.code, year, days },
      },
    });
    return { ...row, days: Number(row.days) };
  });
}

/** Extra leave: + days given or − days taken back, with a reason. Never changed or deleted afterwards. */
export async function addAdjustment(ctx: AuthContext, input: { userId?: unknown; typeCode?: unknown; year?: unknown; days?: unknown; reason?: unknown }) {
  const days = halfDays(input.days, "Days", -366, 366);
  if (days === 0) throw httpError("Enter the days to give (+) or take back (−)", 422);
  const reason = String(input.reason ?? "").trim();
  if (!reason) throw httpError("A reason is required", 422);
  if (reason.length > 300) throw httpError("Keep the reason under 300 letters", 422);
  return withAuthTx(ctx, async (tx) => {
    const policy = await loadPolicyTx(tx, ctx.firmId);
    if (!canGrantRole(ctx, policy)) throw httpError("You cannot give extra leave", 403);
    const userId = String(input.userId ?? "");
    if (ctx.role !== "admin" && userId === ctx.userId) throw httpError("You cannot give extra leave to yourself", 403);
    const user = await assertCanSeeTx(tx, ctx, userId);
    if (ctx.role !== "admin" && user.role !== "staff") throw httpError("A Team Lead gives extra leave only to their own team's staff", 403);
    const type = limitedType(policy, input.typeCode);
    const year = parseYear(input.year, policy.currentYear);
    const row = await tx.leaveAdjustment.create({ data: { firmId: ctx.firmId, userId: user.id, typeCode: type.code, year, days, reason, givenById: ctx.userId } });
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId, userId: ctx.userId, entity: "leave_adjustment", entityId: row.id, action: days > 0 ? "granted" : "deducted",
        description: `${days > 0 ? `${days} extra` : `${-days}`} ${type.name} day(s) ${days > 0 ? "given to" : "taken back from"} ${user.name} (${leaveYearLabel(year, policy.leaveYearStartMonth)}): ${reason}`.slice(0, 1000),
        metadata: { targetUserId: user.id, typeCode: type.code, year, days },
      },
    });
    return { ...row, days: Number(row.days) };
  });
}

/** Annual balance per person for the current leave year: what the staff list and the person page show. */
export async function annualSummaryForUsersTx(tx: AuthTx, firmId: string, userIds: string[]) {
  const policy = await loadPolicyTx(tx, firmId);
  const balances = await balancesForUsersTx(tx, firmId, userIds, policy.currentYear, { policy });
  const out = new Map<string, { left: number; allowed: number; taken: number }>();
  for (const [u, rows] of balances) {
    const a = rows.find((r) => r.code === "annual");
    out.set(u, { left: a?.left ?? 0, allowed: a ? (a.allowed ?? 0) + a.carried + a.extra : 0, taken: a?.taken ?? 0 });
  }
  return out;
}
