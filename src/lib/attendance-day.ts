/**
 * The state of one person's attendance day: the ONE shared rule for a month view (Me page, My Attendance tab; docs/ME_TAB_PLAN.md
 * step 5). Pure: callers pass data they already loaded (own sessions, own approved leave, the firm calendar).
 *
 * Order of the rules (first match wins):
 *   1. a check-in on the day  -> "late" when the first check-in was stored late, otherwise "present" (recorded work always wins,
 *      even on leave or a holiday, so the day cells add up to the month's hours; same rule as the weekly attendance view)
 *   2. a holiday              -> "holiday" (firm holiday, a recurring one on the same month and day)
 *   3. a weekly off           -> "off" (workweek days and the Saturday policy, src/lib/working-days.ts)
 *   4. approved leave         -> "leave" (a half day says which half)
 *   5. before the person joined -> "not_joined"
 *   6. today                  -> "today" (not checked in yet: never "absent" before the day is over)
 *   7. a later day            -> "upcoming"
 *   8. otherwise              -> "absent"
 * Dates are YYYY-MM-DD in the firm's timezone.
 */
import { checkHoliday, isWorkingDay, type FirmCalendar } from "./working-days";

export type DayState = "present" | "late" | "holiday" | "off" | "leave" | "not_joined" | "today" | "upcoming" | "absent";

export interface DaySession {
  date: string;
  /** Firm-time HH:MM of the first check-in, and of the check-out (null while working or never checked out). */
  checkIn: string | null;
  checkOut: string | null;
  lateStatus: string | null;
  lateMinutes: number | null;
  /** Stored total plus approved corrections. */
  effectiveWorkMinutes: number;
}
export interface DayLeave { startDate: string; endDate: string; type: string; halfDay: string | null }

export interface AttendanceDay {
  date: string;
  state: DayState;
  /** Holiday name, the off-day reason, or the leave type. */
  label: string | null;
  halfDay: string | null;
  checkIn: string | null;
  checkOut: string | null;
  lateMinutes: number | null;
  workedMinutes: number | null;
}

export interface AttendanceMonthTotals {
  /** Working days of the month up to today (holidays and weekly offs left out). */
  workingDaysSoFar: number;
  daysPresent: number;
  lateCount: number;
  absent: number;
  /** Leave days (a half day counts 0.5). */
  leaveDays: number;
  workedMinutes: number;
  /** Average first check-in (HH:MM) over the days with a check-in; null without any. */
  averageCheckIn: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Every date of the month "YYYY-MM". */
export function monthDates(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${month}-${pad(i + 1)}`);
}

export function isMonthStr(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}$/.test(s)) return false;
  const m = Number(s.slice(5));
  return m >= 1 && m <= 12;
}

export function dayStateOf(date: string, ctx: { today: string; calendar: FirmCalendar; joinedOn: string | null; session?: DaySession; leave?: DayLeave }): AttendanceDay {
  const base = { date, label: null, halfDay: null, checkIn: null, checkOut: null, lateMinutes: null, workedMinutes: null };
  const s = ctx.session;
  if (s) {
    return {
      ...base,
      state: s.lateStatus === "late" ? "late" : "present",
      label: ctx.leave ? ctx.leave.type : null,
      halfDay: ctx.leave?.halfDay ?? null,
      checkIn: s.checkIn,
      checkOut: s.checkOut,
      lateMinutes: s.lateStatus === "late" ? s.lateMinutes : null,
      workedMinutes: s.effectiveWorkMinutes,
    };
  }
  const holiday = checkHoliday(date, ctx.calendar.holidays);
  if (holiday.isHoliday) return { ...base, state: "holiday", label: holiday.holidayName ?? "Holiday" };
  const working = isWorkingDay(date, ctx.calendar);
  if (!working.isWorking) return { ...base, state: "off", label: working.reason ?? "Weekly off" };
  if (ctx.leave) return { ...base, state: "leave", label: ctx.leave.type, halfDay: ctx.leave.halfDay };
  if (ctx.joinedOn && date < ctx.joinedOn) return { ...base, state: "not_joined" };
  if (date === ctx.today) return { ...base, state: "today" };
  if (date > ctx.today) return { ...base, state: "upcoming" };
  return { ...base, state: "absent" };
}

/** The month's days and totals. Leave: the person's approved requests (any that overlap the month). */
export function attendanceMonth(input: {
  month: string;
  today: string;
  calendar: FirmCalendar;
  joinedOn: string | null;
  sessions: readonly DaySession[];
  leaves: readonly DayLeave[];
}): { days: AttendanceDay[]; totals: AttendanceMonthTotals } {
  const byDate = new Map(input.sessions.map((s) => [s.date, s]));
  const days = monthDates(input.month).map((date) =>
    dayStateOf(date, {
      today: input.today,
      calendar: input.calendar,
      joinedOn: input.joinedOn,
      session: byDate.get(date),
      leave: input.leaves.find((l) => l.startDate <= date && l.endDate >= date),
    })
  );

  let workingDaysSoFar = 0, daysPresent = 0, lateCount = 0, absent = 0, leaveDays = 0, workedMinutes = 0, checkInSum = 0, checkIns = 0;
  for (const d of days) {
    // Today counts only once checked in ("today" = not checked in yet, never a missed day).
    if (d.date > input.today || d.state === "not_joined" || d.state === "today") continue;
    const isWork = d.state !== "holiday" && d.state !== "off";
    if (isWork) workingDaysSoFar++;
    if (d.state === "present" || d.state === "late") {
      daysPresent++;
      if (d.state === "late") lateCount++;
      workedMinutes += d.workedMinutes ?? 0;
      if (d.checkIn) { const [h, m] = d.checkIn.split(":").map(Number); checkInSum += h * 60 + m; checkIns++; }
    }
    if (d.state === "absent") absent++;
    if (d.state === "leave") leaveDays += d.halfDay ? 0.5 : 1;
  }
  // Approved leave still ahead in the month is counted too (it is planned, not guessed).
  for (const d of days) if (d.date > input.today && d.state === "leave") leaveDays += d.halfDay ? 0.5 : 1;
  const avg = checkIns ? Math.round(checkInSum / checkIns) : null;
  return {
    days,
    totals: { workingDaysSoFar, daysPresent, lateCount, absent, leaveDays, workedMinutes, averageCheckIn: avg === null ? null : `${pad(Math.floor(avg / 60))}:${pad(avg % 60)}` },
  };
}
