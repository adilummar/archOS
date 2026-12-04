/**
 * Time-based filtering for the Projects page (pure, no DB, no React).
 *
 * A project is matched on ONE of its dates (created / start / deadline / completed) against a period resolved from the firm's
 * "today" (YYYY-MM-DD, firm timezone). All comparisons are on calendar-date strings, so there is no time-of-day or DST drift.
 * A project that has no value for the chosen date (e.g. no deadline set) is NOT in any period: it only shows under "Any time".
 */
import { getDateInTimezone } from "./timezone";

export type ProjectTimeField = "created" | "start" | "deadline" | "completed";
export type ProjectTimePeriod =
  | "all"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "this_year"
  | "last_30"
  | "next_30"
  | "custom";

export interface DateRange {
  /** Inclusive lower bound, null = open-ended. */
  from: string | null;
  /** Inclusive upper bound, null = open-ended. */
  to: string | null;
}

export const TIME_FIELD_LABEL: Record<ProjectTimeField, string> = {
  created: "Created",
  start: "Start date",
  deadline: "Deadline",
  completed: "Completed on",
};

/** How to name the date in a sentence ("Projects with no deadline are left out"). */
export const TIME_FIELD_NOUN: Record<ProjectTimeField, string> = {
  created: "created date",
  start: "start date",
  deadline: "deadline",
  completed: "completion date",
};

export const TIME_PERIOD_LABEL: Record<ProjectTimePeriod, string> = {
  all: "Any time",
  this_week: "This week",
  last_week: "Last week",
  this_month: "This month",
  last_month: "Last month",
  this_quarter: "This quarter",
  this_year: "This year",
  last_30: "Last 30 days",
  next_30: "Next 30 days",
  custom: "Custom range",
};

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const parts = (s: string): [number, number, number] => {
  const [y, m, d] = s.split("-").map(Number);
  return [y, m, d];
};
const utc = (s: string) => {
  const [y, m, d] = parts(s);
  return new Date(Date.UTC(y, m - 1, d));
};
const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const dt = utc(s);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmt(dt);
};
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Monday of the week containing `s` (weeks run Monday to Sunday, like the rest of the app). */
const mondayOf = (s: string) => {
  const dow = utc(s).getUTCDay(); // 0 = Sunday
  return addDays(s, dow === 0 ? -6 : 1 - dow);
};

const isDateStr = (s: string | undefined | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * The inclusive date range of a period, or null when the period means "no time filter" (Any time, or a custom range with
 * no usable date). A custom range accepts one open end; if both are set in the wrong order they are swapped.
 */
export function resolvePeriod(period: ProjectTimePeriod, today: string, custom?: { from?: string; to?: string }): DateRange | null {
  const [y, m] = parts(today);
  switch (period) {
    case "all":
      return null;
    case "this_week": {
      const mon = mondayOf(today);
      return { from: mon, to: addDays(mon, 6) };
    }
    case "last_week": {
      const mon = addDays(mondayOf(today), -7);
      return { from: mon, to: addDays(mon, 6) };
    }
    case "this_month":
      return { from: ymd(y, m, 1), to: ymd(y, m, lastDayOfMonth(y, m)) };
    case "last_month": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return { from: ymd(py, pm, 1), to: ymd(py, pm, lastDayOfMonth(py, pm)) };
    }
    case "this_quarter": {
      const startMonth = Math.floor((m - 1) / 3) * 3 + 1;
      const endMonth = startMonth + 2;
      return { from: ymd(y, startMonth, 1), to: ymd(y, endMonth, lastDayOfMonth(y, endMonth)) };
    }
    case "this_year":
      return { from: ymd(y, 1, 1), to: ymd(y, 12, 31) };
    case "last_30":
      return { from: addDays(today, -30), to: today };
    case "next_30":
      return { from: today, to: addDays(today, 30) };
    case "custom": {
      const from = isDateStr(custom?.from) ? custom!.from : null;
      const to = isDateStr(custom?.to) ? custom!.to : null;
      if (!from && !to) return null;
      if (from && to && from > to) return { from: to, to: from };
      return { from, to };
    }
    default:
      return null;
  }
}

/** True when the calendar date falls inside the range (bounds inclusive). An empty / missing date is never inside a range. */
export function inRange(dateStr: string, range: DateRange): boolean {
  if (!dateStr) return false;
  if (range.from && dateStr < range.from) return false;
  if (range.to && dateStr > range.to) return false;
  return true;
}

export interface ProjectDates {
  createdAt?: string | null;
  startDate?: string | null;
  expectedEndDate?: string | null;
  actualEndDate?: string | null;
}

/** The project's calendar date (firm timezone) for the chosen field, "" when it has none. */
export function projectDateOf(p: ProjectDates, field: ProjectTimeField, timeZone: string): string {
  const raw = field === "created" ? p.createdAt : field === "start" ? p.startDate : field === "deadline" ? p.expectedEndDate : p.actualEndDate;
  return getDateInTimezone(raw ?? null, timeZone);
}

/** Keep only the projects whose chosen date is inside the range. A null range keeps everything. */
export function filterProjectsByTime<T extends ProjectDates>(projects: readonly T[], field: ProjectTimeField, range: DateRange | null, timeZone: string): T[] {
  if (!range) return [...projects];
  return projects.filter((p) => inRange(projectDateOf(p, field, timeZone), range));
}
