/**
 * "Done" on the Me page's My Work tab (docs/ME_TAB_PLAN.md step 4). Pure, so the server and the tests share one definition.
 *
 * Period: firm-timezone calendar days, both ends included. Presets: this week (Monday to Sunday) and this month.
 * A task counts as done in the period when its completion date (firm timezone) falls inside it.
 *
 * On time or late (per task, shown on the row; no totals are shown until the owner signs off the formula, plan step 6):
 *   handed in = the last submission for review when the task went through review (approvedAt set), otherwise the completion
 *   time. A reviewer's delay is not the assignee's lateness.
 *   on time = handed-in date (firm timezone) on or before the due date (firm timezone). No due date = "no_due_date".
 *   The due date is the task's current one (a reviewer who sends work back may move it).
 */
import { getDateInTimezone } from "./timezone";
import { weekStartMonday } from "./my-work";
import { weekEndSunday } from "./task-overview";

export type DonePreset = "week" | "month";
export type Timeliness = "on_time" | "late" | "no_due_date";

/** Longest custom range the server accepts (days, both ends included). */
export const MAX_RANGE_DAYS = 366;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in YYYY-MM-DD form. */
export function isDateStr(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

export function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The preset period around today (firm timezone date). */
export function presetRange(preset: DonePreset, todayStr: string): { from: string; to: string } {
  if (preset === "week") return { from: weekStartMonday(todayStr), to: weekEndSunday(todayStr) };
  const [y, m] = todayStr.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

/** Checks a requested range; returns the problem in plain words, or null when it is fine. */
export function rangeProblem(from: unknown, to: unknown): string | null {
  if (!isDateStr(from) || !isDateStr(to)) return "Dates must be real days written as YYYY-MM-DD.";
  if (from > to) return "The start date is after the end date.";
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) return `Choose a period of at most ${MAX_RANGE_DAYS} days.`;
  return null;
}

export interface DoneTaskInput {
  dueDate: Date | string | null;
  completedAt: Date | string | null;
  approvedAt?: Date | string | null;
  lastSubmittedAt?: Date | string | null;
}

/** When the assignee handed the work in (see the header). */
export function handedInAt(t: DoneTaskInput): Date | string | null {
  if (t.approvedAt && t.lastSubmittedAt) return t.lastSubmittedAt;
  return t.completedAt;
}

export function timelinessOf(t: DoneTaskInput, tz: string): { timeliness: Timeliness; daysLate: number } {
  const due = t.dueDate ? getDateInTimezone(t.dueDate, tz) : "";
  const handed = handedInAt(t);
  const handedDay = handed ? getDateInTimezone(handed, tz) : "";
  if (!due || !handedDay) return { timeliness: "no_due_date", daysLate: 0 };
  if (handedDay <= due) return { timeliness: "on_time", daysLate: 0 };
  return { timeliness: "late", daysLate: daysBetween(due, handedDay) };
}
