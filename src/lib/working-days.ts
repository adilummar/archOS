import { parseISO, format, addDays, subDays } from "date-fns";

export interface FirmCalendarHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  isRecurring?: boolean;
}

export interface FirmCalendar {
  workweekDays: number[]; // 1=Mon, ..., 7=Sun
  saturdayPolicy: string; // 'all_off' | 'all_working' | 'second_fourth_off' | 'first_third_off'
  holidays: FirmCalendarHoliday[];
  timezone?: string;
}

export const DEFAULT_FIRM_CALENDAR: FirmCalendar = {
  workweekDays: [1, 2, 3, 4, 5],
  saturdayPolicy: "all_off",
  holidays: [],
  timezone: "Asia/Kolkata",
};

/**
 * Returns the 1-based index (1st, 2nd, 3rd, 4th, 5th) of the Saturday in its month.
 */
export function getSaturdayOccurrence(date: Date): number {
  const dayOfMonth = date.getDate();
  return Math.ceil(dayOfMonth / 7);
}

/**
 * Evaluates whether a given Saturday is configured as an off day.
 */
export function isSaturdayOff(date: Date, saturdayPolicy: string, workweekDays: number[]): { isOff: boolean; reason: string } {
  // If Saturday (6) is not in workweek days at all, it's off
  if (!workweekDays.includes(6)) {
    return { isOff: true, reason: "Saturday Weekly Off" };
  }

  const policy = saturdayPolicy || "all_off";

  if (policy === "all_working") {
    return { isOff: false, reason: "" };
  }

  if (policy === "all_off") {
    return { isOff: true, reason: "Saturday Off" };
  }

  const occurrence = getSaturdayOccurrence(date);

  if (policy === "second_fourth_off") {
    if (occurrence === 2 || occurrence === 4) {
      return { isOff: true, reason: `${occurrence === 2 ? "2nd" : "4th"} Saturday Off` };
    }
    return { isOff: false, reason: "" };
  }

  if (policy === "first_third_off") {
    if (occurrence === 1 || occurrence === 3) {
      return { isOff: true, reason: `${occurrence === 1 ? "1st" : "3rd"} Saturday Off` };
    }
    return { isOff: false, reason: "" };
  }

  return { isOff: true, reason: "Saturday Off" };
}

/**
 * Checks if a given YYYY-MM-DD string matches any holiday in the list.
 */
export function checkHoliday(
  dateStr: string,
  holidays: FirmCalendarHoliday[]
): { isHoliday: boolean; holidayName?: string } {
  if (!holidays || holidays.length === 0) return { isHoliday: false };

  const monthDay = dateStr.slice(5); // "MM-DD"

  for (const h of holidays) {
    if (h.date === dateStr) {
      return { isHoliday: true, holidayName: h.name };
    }
    if (h.isRecurring && h.date.slice(5) === monthDay) {
      return { isHoliday: true, holidayName: `${h.name} (Annual)` };
    }
  }

  return { isHoliday: false };
}

/**
 * Checks whether a given date is a working day under the firm's calendar rules.
 */
export function isWorkingDay(
  input: Date | string,
  calendar: FirmCalendar
): { isWorking: boolean; reason?: string } {
  const date = typeof input === "string" ? parseISO(input.slice(0, 10)) : input;
  if (isNaN(date.getTime())) {
    return { isWorking: false, reason: "Invalid date" };
  }

  const dateStr = format(date, "yyyy-MM-dd");
  const dayOfWeek = date.getDay(); // 0 = Sunday, 1 = Monday ... 6 = Saturday
  const isoDay = dayOfWeek === 0 ? 7 : dayOfWeek;

  const workweekDays = calendar.workweekDays?.length ? calendar.workweekDays : [1, 2, 3, 4, 5];

  // 1. Saturday check
  if (isoDay === 6) {
    const satCheck = isSaturdayOff(date, calendar.saturdayPolicy, workweekDays);
    if (satCheck.isOff) {
      return { isWorking: false, reason: satCheck.reason };
    }
  } else {
    // 2. Regular weekday check (Sun = 7, Mon..Fri = 1..5)
    if (!workweekDays.includes(isoDay)) {
      const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
      return { isWorking: false, reason: `${dayNames[dayOfWeek]} Off` };
    }
  }

  // 3. Holiday check
  const holidayCheck = checkHoliday(dateStr, calendar.holidays);
  if (holidayCheck.isHoliday) {
    return { isWorking: false, reason: holidayCheck.holidayName || "Firm Holiday" };
  }

  return { isWorking: true };
}

/**
 * Finds the next working day starting strictly after the provided date.
 */
export function getNextWorkingDay(
  input: Date | string,
  calendar: FirmCalendar,
  maxSearchDays = 60
): Date {
  let current = typeof input === "string" ? parseISO(input.slice(0, 10)) : input;
  current = addDays(current, 1);

  for (let i = 0; i < maxSearchDays; i++) {
    const status = isWorkingDay(current, calendar);
    if (status.isWorking) {
      return current;
    }
    current = addDays(current, 1);
  }

  return current;
}

/**
 * If the provided date is a non-working day, shifts it to the nearest working day.
 * If already a working day, returns the same date.
 */
export function snapToWorkingDay(
  input: Date | string,
  calendar: FirmCalendar,
  direction: "forward" | "backward" = "forward"
): Date {
  let current = typeof input === "string" ? parseISO(input.slice(0, 10)) : input;
  const status = isWorkingDay(current, calendar);
  if (status.isWorking) return current;

  for (let i = 0; i < 60; i++) {
    current = direction === "forward" ? addDays(current, 1) : subDays(current, 1);
    const check = isWorkingDay(current, calendar);
    if (check.isWorking) return current;
  }

  return current;
}

/**
 * Calculates business days between start and end date inclusive,
 * excluding weekly-offs, non-working Saturdays, and firm holidays.
 */
export function calculateWorkingDays(
  startDateStr: string,
  endDateStr: string,
  calendar: FirmCalendar
): number {
  const start = parseISO(startDateStr);
  const end = parseISO(endDateStr);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return 0;

  let count = 0;
  let current = start;

  while (current <= end) {
    const status = isWorkingDay(current, calendar);
    if (status.isWorking) {
      count++;
    }
    current = addDays(current, 1);
  }

  return count;
}
