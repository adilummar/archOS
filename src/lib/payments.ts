/**
 * The payment schedule of a project: rules and sums. Pure, so every rule is unit-tested (test_payments.ts). Plan: docs/FIRM_BUSINESS_PLAN.md step 2.
 * The status is worked out, never typed. Whether a payment is billed comes from the invoices (step 3a, invoice.service.ts); "Paid" comes with step 3b.
 */
import { inputError, parseText } from "./platform-firm-input";
import { parseAmount, parseDay } from "./billing";

/** Amounts: Admin and Accounts (owner, 2026-12-11). A Team Lead sees the schedule of their own projects without amounts; Staff see nothing. */
export const canSeeMoney = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin" || role === "accounts";
export const canSeeSchedule = (role: string | null | undefined): boolean => canSeeMoney(role) || role === "team_lead";
/** Accounts divide the fee; only an Admin agrees or changes it. */
export const canChangeFee = (role: string | null | undefined): boolean => role === "admin" || role === "super_admin";

export const MAX_MILESTONES = 40;
const paise = (n: number) => Math.round(n * 100);
export const sumAmounts = (amounts: readonly number[]): number => amounts.reduce((n, a) => n + paise(a), 0) / 100;

// ── Ready to bill ───────────────────────────────────────────────────────────────────────────────

export interface StageState { id: string; order: number; status: string; isArchived: boolean; tasks: number }

/**
 * Is this stage's work really finished? The app marks a stage without tasks as completed as soon as any task of the project is finished, so such
 * a stage counts only when every stage before it is completed too.
 */
export function isStageDone(stage: StageState, all: readonly StageState[]): boolean {
  if (stage.status !== "completed") return false;
  return stage.tasks > 0 || all.every((s) => s.isArchived || s.order >= stage.order || s.status === "completed");
}

export type MilestoneStatus = "ready" | "upcoming";
export interface MilestoneState {
  status: MilestoneStatus;
  /** Nothing can make it ready: its stage was deleted or archived, and it has no date. */
  needsPlan: boolean;
  /** Its expected date has passed but the stage is not finished. */
  late: boolean;
}

/** With a stage: ready when the stage is finished. Without: ready on its date. Everything is ready once the project is completed. */
export function milestoneState(m: { stageId: string | null; expectedDate: string | null }, project: { status: string; stages: readonly StageState[] }, today: string): MilestoneState {
  const stage = m.stageId ? project.stages.find((s) => s.id === m.stageId) : undefined;
  const live = !!stage && (!stage.isArchived || stage.status === "completed");
  const dateCame = !!m.expectedDate && m.expectedDate <= today;
  const ready = project.status === "completed" || (live ? isStageDone(stage, project.stages) : dateCame && project.status !== "cancelled");
  return {
    status: ready ? "ready" : "upcoming",
    needsPlan: !ready && !live && !m.expectedDate,
    late: !ready && live && !!m.expectedDate && m.expectedDate < today,
  };
}

// ── Dividing the fee ────────────────────────────────────────────────────────────────────────────

/** Amounts for these percentages. When they make 100%, the last part takes the rounding, so the sum is exactly the fee. */
export function splitFee(fee: number, percents: readonly number[]): number[] {
  const amounts = percents.map((p) => Math.round(fee * p) / 100);
  const last = amounts.length - 1;
  if (last >= 0 && Math.abs(percents.reduce((a, b) => a + b, 0) - 100) < 0.001) amounts[last] = (paise(fee) - paise(sumAmounts(amounts.slice(0, last)))) / 100;
  return amounts;
}

export interface MilestoneInput { id: string | null; name: string; amount: number; stageId: string | null; expectedDate: string | null }
export interface ScheduleInput { fee: number; reason: string; milestones: MilestoneInput[]; version: string }

export function parseSchedule(body: unknown): ScheduleInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  const b = body as Record<string, unknown>;
  const fee = parseAmount(b.fee, "The agreed fee");
  if (!Array.isArray(b.milestones) || b.milestones.length > MAX_MILESTONES) throw inputError(`A schedule can have up to ${MAX_MILESTONES} payments`);
  const id = (v: unknown) => (typeof v === "string" && v ? v : null);
  const milestones = b.milestones.map((raw, i): MilestoneInput => {
    const m = (raw ?? {}) as Record<string, unknown>;
    const name = parseText(m.name, `The name of payment ${i + 1}`, 120, true);
    const amount = parseAmount(m.amount, `The amount of "${name}"`);
    if (amount <= 0) throw inputError(`Enter an amount for "${name}"`);
    const stageId = id(m.stageId);
    const expectedDate = m.expectedDate ? parseDay(m.expectedDate, `The date of "${name}"`) : null;
    if (!stageId && !expectedDate) throw inputError(`Choose a stage or a date for "${name}", so that ARCH OS knows when it can be billed`);
    return { id: id(m.id), name, amount, stageId, expectedDate };
  });
  const ids = milestones.flatMap((m) => m.id ?? []);
  if (new Set(ids).size !== ids.length) throw inputError("Invalid request");
  if (milestones.length) {
    if (fee <= 0) throw inputError("Enter the agreed fee first");
    const rest = (paise(fee) - paise(sumAmounts(milestones.map((m) => m.amount)))) / 100;
    if (rest !== 0) throw inputError(`The payments must add up to the agreed fee. They are ₹${Math.abs(rest).toLocaleString("en-IN")} ${rest > 0 ? "short" : "too much"}.`);
  }
  return { fee, reason: parseText(b.reason, "The reason", 300, false), milestones, version: typeof b.version === "string" ? b.version : "" };
}
