// Relative imports on purpose: this module is pure and is unit-tested with plain ts-node (no "@/" alias resolver).
import { isCheckInLate } from "./timezone";
import { checkHoliday, isWorkingDay, type FirmCalendar } from "./working-days";

/**
 * Lateness of the FIRST check-in of a day, decided once at check-in time (pure: no DB, no clock).
 *
 * - not_applicable: the firm is closed that day (holiday or weekly off) or the person is on approved leave. Priority when
 *   several apply: holiday, then weekend, then approved leave (firm-level reasons win over the personal one).
 * - late: strictly after officeStartTime + graceMinutes, to the second, in the firm's timezone.
 *   lateMinutes is measured from officeStartTime (not from the end of the grace window), rounded up.
 * - on_time: otherwise.
 * The inputs used (start time, grace) are returned so they can be stored as a snapshot next to the result.
 */
export type LateStatus = "on_time" | "late" | "not_applicable";
export type LateReason = "weekend" | "holiday" | "approved_leave";

export interface LatenessResult {
  lateStatus: LateStatus;
  lateMinutes: number;
  lateReason: LateReason | null;
  lateOfficeStartTime: string;
  lateGraceMinutesApplied: number;
}

export interface LatenessInput {
  checkIn: Date;
  /** The firm-local calendar date (YYYY-MM-DD) of this check-in. */
  localDate: string;
  timeZone: string;
  officeStartTime: string;
  graceMinutes: number;
  calendar: FirmCalendar;
  hasApprovedLeave: boolean;
}

export function computeLateness(input: LatenessInput): LatenessResult {
  const officeStartTime = /^\d{1,2}:\d{2}$/.test(input.officeStartTime || "") ? input.officeStartTime : "09:15";
  const grace = Math.max(0, Math.floor(Number.isFinite(input.graceMinutes) ? input.graceMinutes : 0));
  const base = { lateOfficeStartTime: officeStartTime, lateGraceMinutesApplied: grace };

  const dateStr = input.localDate.slice(0, 10);
  let reason: LateReason | null = null;
  if (checkHoliday(dateStr, input.calendar.holidays).isHoliday) {
    reason = "holiday";
  } else if (!isWorkingDay(dateStr, { ...input.calendar, holidays: [] }).isWorking) {
    reason = "weekend";
  } else if (input.hasApprovedLeave) {
    reason = "approved_leave";
  }
  if (reason) return { lateStatus: "not_applicable", lateMinutes: 0, lateReason: reason, ...base };

  const r = isCheckInLate(input.checkIn, input.timeZone, officeStartTime, grace);
  return r.isLate
    ? { lateStatus: "late", lateMinutes: r.minutesLate, lateReason: null, ...base }
    : { lateStatus: "on_time", lateMinutes: 0, lateReason: null, ...base };
}
