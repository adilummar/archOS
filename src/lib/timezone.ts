/**
 * Timezone and Attendance Utility functions for ARCH OS.
 * Operates using IANA timezones (e.g. "Asia/Kolkata", "America/New_York", "UTC").
 */

/**
 * Constructing Intl.DateTimeFormat is expensive (tens of microseconds). It used to be built on every
 * call - including inside sort comparators and per-row filters (perf audit F-09). Formatters are
 * stateless, so cache one per (locale, options). Invalid timezones still throw from the constructor
 * (callers keep their existing try/catch fallbacks) and are never cached.
 */
const dtfCache = new Map<string, Intl.DateTimeFormat>();
// Every call site uses one fixed option shape per `kind`, so (kind, locale, timeZone) identifies the formatter.
// (The first version keyed on JSON.stringify(options) per call, which was itself measurable overhead: perf audit B2.)
function getCachedDtf(kind: string, locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = kind + "|" + locale + "|" + (options.timeZone ?? "");
  let f = dtfCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options);
    dtfCache.set(key, f);
  }
  return f;
}

export interface TimezoneTime {
  hours: number;
  minutes: number;
  formatted: string; // HH:mm in target timezone
}

/**
 * Extracts the local hours and minutes of a timestamp in the specified IANA timezone.
 */
export function getTimeInTimezone(dateInput: Date | string, timeZone = "Asia/Kolkata"): TimezoneTime {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) {
    return { hours: 0, minutes: 0, formatted: "—" };
  }

  try {
    const formatter = getCachedDtf("time", "en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    let hours = 0;
    let minutes = 0;

    for (const part of parts) {
      if (part.type === "hour") hours = parseInt(part.value, 10) % 24;
      if (part.type === "minute") minutes = parseInt(part.value, 10);
    }

    const formatted = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    return { hours, minutes, formatted };
  } catch {
    const hours = date.getUTCHours();
    const minutes = date.getUTCMinutes();
    const formatted = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    return { hours, minutes, formatted };
  }
}

/** Local seconds since midnight of a timestamp in the given IANA timezone (null when the input or timezone is invalid). */
export function getSecondsOfDayInTimezone(dateInput: Date | string, timeZone = "Asia/Kolkata"): number | null {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) return null;
  try {
    const parts = getCachedDtf("secOfDay", "en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    let h = 0, m = 0, s = 0;
    for (const part of parts) {
      if (part.type === "hour") h = parseInt(part.value, 10) % 24;
      if (part.type === "minute") m = parseInt(part.value, 10);
      if (part.type === "second") s = parseInt(part.value, 10);
    }
    return h * 3600 + m * 60 + s;
  } catch {
    return null;
  }
}

/**
 * Determines whether a check-in timestamp is classified as "late" in the firm's timezone.
 *
 * Late means strictly AFTER officeStartTime + graceMinutes, compared to the second.
 * Example: officeStartTime = "09:15", graceMinutes = 0
 * - 09:15:00 in the firm's timezone => NOT late (on time)
 * - 09:15:01 => LATE
 * `minutesLate` is measured from officeStartTime (not from the end of the grace window), rounded up; 0 when not late.
 *
 * Argument order is (checkInTime, timeZone, officeStartTime, graceMinutes). NOTE the result is an OBJECT: read `.isLate`.
 */
export function isCheckInLate(
  checkInTime: Date | string,
  timeZone = "Asia/Kolkata",
  officeStartTime = "09:15",
  graceMinutes = 0
): { isLate: boolean; minutesLate: number; checkInFormatted: string; threshold: string } {
  const { formatted } = getTimeInTimezone(checkInTime, timeZone);
  const threshold = officeStartTime || "09:15";
  const secondsOfDay = getSecondsOfDayInTimezone(checkInTime, timeZone);
  if (formatted === "—" || secondsOfDay === null) {
    return { isLate: false, minutesLate: 0, checkInFormatted: "—", threshold };
  }

  const [threshH = 9, threshM = 15] = threshold.split(":").map(Number);
  const startSeconds = threshH * 3600 + threshM * 60;
  const grace = Math.max(0, Math.floor(Number.isFinite(graceMinutes) ? graceMinutes : 0));
  const isLate = secondsOfDay > startSeconds + grace * 60;
  return {
    isLate,
    minutesLate: isLate ? Math.ceil((secondsOfDay - startSeconds) / 60) : 0,
    checkInFormatted: formatted,
    threshold,
  };
}

/**
 * Returns the current date (YYYY-MM-DD) in the specified firm timezone.
 */
export function getTodayInTimezone(timeZone = "Asia/Kolkata"): string {
  try {
    const formatter = getCachedDtf("today", "en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    });
    return formatter.format(new Date()); // Formats as YYYY-MM-DD
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Returns a calendar date string (YYYY-MM-DD) in the specified firm timezone.
 * Handles Date objects, ISO strings, and date-only strings truthfully.
 */
// Pure function of (string, timezone). Task lists hold a few dozen distinct due dates repeated thousands of times and
// sort/filter/overview/row code all call this per task, so memoise string inputs (bounded; perf audit B2).
const dateInTzCache = new Map<string, string>();
const DATE_IN_TZ_CACHE_MAX = 20000;

export function getDateInTimezone(dateInput: Date | string | null | undefined, timeZone = "Asia/Kolkata"): string {
  if (!dateInput) return "";
  if (typeof dateInput === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) return dateInput;
    const key = timeZone + "|" + dateInput;
    const hit = dateInTzCache.get(key);
    if (hit !== undefined) return hit;
    const computed = computeDateInTimezone(dateInput, timeZone);
    if (dateInTzCache.size >= DATE_IN_TZ_CACHE_MAX) dateInTzCache.clear();
    dateInTzCache.set(key, computed);
    return computed;
  }
  return computeDateInTimezone(dateInput, timeZone);
}

function computeDateInTimezone(dateInput: Date | string, timeZone: string): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) return "";
  try {
    const formatter = getCachedDtf("date", "en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return formatter.format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Converts a calendar date string (YYYY-MM-DD) and a local time string (HH:mm)
 * in an IANA timezone into the exact UTC Date instant.
 *
 * Example: dateStr = "2026-10-18", timeStr = "18:00", timeZone = "Asia/Kolkata"
 * => 2026-10-18T12:30:00.000Z
 */
export function localTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
  const [year, month, day] = dateStr.slice(0, 10).split('-').map(Number);
  const [hours, minutes] = timeStr.split(':').map(Number);

  if (isNaN(year) || isNaN(month) || isNaN(day) || isNaN(hours) || isNaN(minutes)) {
    throw new Error(`Invalid date or time format: date=${dateStr}, time=${timeStr}`);
  }

  const approxUtc = new Date(Date.UTC(year, month - 1, day, hours, minutes, 0, 0));

  const formatter = getCachedDtf("localToUtc", 'en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false
  });

  const parts = formatter.formatToParts(approxUtc);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  let h = parseInt(map.hour, 10);
  if (h === 24) h = 0;

  const tzAsUtc = new Date(Date.UTC(
    parseInt(map.year, 10),
    parseInt(map.month, 10) - 1,
    parseInt(map.day, 10),
    h,
    parseInt(map.minute, 10),
    parseInt(map.second, 10)
  ));

  const offsetMs = tzAsUtc.getTime() - approxUtc.getTime();
  const exactUtc = new Date(approxUtc.getTime() - offsetMs);
  return exactUtc;
}

/** "16 Dec 2026, 11:50 PM" for a timestamp, read in the given zone rather than the viewer's device clock (audit CRM-02). */
export function formatDateTimeInTimezone(dateInput: Date | string, timeZone = "Asia/Kolkata"): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) return "—";
  try {
    const day = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(date);
    const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(date);
    return `${day}, ${time}`;
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ");
  }
}

/**
 * "5:59 pm" (or "5:59pm" with tight) for an instant, read in the firm's time zone, not the viewer's browser (audit DASH-05,
 * owner 2026-12-17: India time). "-" for no time.
 */
export function clockInTimezone(dateInput: Date | string | null | undefined, timeZone = "Asia/Kolkata", tight = false): string {
  if (!dateInput) return "-";
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) return "-";
  const { hours, minutes } = getTimeInTimezone(date, timeZone);
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${String(minutes).padStart(2, "0")}${tight ? "" : " "}${hours < 12 ? "am" : "pm"}`;
}

/** The hour of the day (0-23) in the firm's time zone, for greetings. */
export function hourInTimezone(dateInput: Date | string, timeZone = "Asia/Kolkata"): number {
  return getTimeInTimezone(dateInput, timeZone).hours;
}
