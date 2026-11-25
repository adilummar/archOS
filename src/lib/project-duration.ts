import { getDateInTimezone } from "./timezone";
import { format } from "date-fns";

export interface ProjectDurationResult {
  status: "active" | "future" | "not_set";
  formattedStartDate: string;
  years: number;
  days: number;
  totalDays: number;
  daysUntilStart?: number;
  displayMain: string;
  displaySub: string;
}

/**
 * Checks whether a given year is a leap year in the Gregorian calendar.
 */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Calculates project duration accounting for calendar anniversaries, leap years,
 * firm timezone boundaries, and future start dates.
 *
 * @param startDateInput Project persisted startDate (ISO string, YYYY-MM-DD, or Date)
 * @param timeZone Firm IANA timezone (default "Asia/Kolkata")
 * @param referenceDate Optional current date override for deterministic testing
 */
export function calculateProjectDuration(
  startDateInput: Date | string | null | undefined,
  timeZone = "Asia/Kolkata",
  referenceDate?: Date
): ProjectDurationResult {
  if (!startDateInput) {
    return {
      status: "not_set",
      formattedStartDate: "",
      years: 0,
      days: 0,
      totalDays: 0,
      displayMain: "Start date not set",
      displaySub: "Set start date in project details",
    };
  }

  // Convert start date and reference date to calendar dates (YYYY-MM-DD) in firm timezone
  const startCalStr = getDateInTimezone(startDateInput, timeZone);
  if (!startCalStr || !/^\d{4}-\d{2}-\d{2}$/.test(startCalStr)) {
    return {
      status: "not_set",
      formattedStartDate: "",
      years: 0,
      days: 0,
      totalDays: 0,
      displayMain: "Start date not set",
      displaySub: "Set start date in project details",
    };
  }

  const refDate = referenceDate || new Date();
  const nowCalStr = getDateInTimezone(refDate, timeZone);

  const [sY, sM, sD] = startCalStr.split("-").map(Number);
  const [nY, nM, nD] = nowCalStr.split("-").map(Number);

  const startUtc = new Date(Date.UTC(sY, sM - 1, sD));
  const nowUtc = new Date(Date.UTC(nY, nM - 1, nD));

  const formattedStartDate = format(startUtc, "d MMM yyyy");

  // Future start date
  if (startCalStr > nowCalStr) {
    const diffMs = startUtc.getTime() - nowUtc.getTime();
    const daysUntilStart = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));
    return {
      status: "future",
      formattedStartDate,
      years: 0,
      days: 0,
      totalDays: 0,
      daysUntilStart,
      displayMain: `Starts in ${daysUntilStart} ${daysUntilStart === 1 ? "day" : "days"}`,
      displaySub: `Start date: ${formattedStartDate}`,
    };
  }

  // Total elapsed calendar days
  const totalDays = Math.max(0, Math.round((nowUtc.getTime() - startUtc.getTime()) / (1000 * 60 * 60 * 24)));

  // Calculate completed years using calendar anniversaries
  let completedYears = 0;
  let lastAnniversaryUtc = startUtc;

  while (true) {
    const nextYear = sY + completedYears + 1;
    // Handle Feb 29 leap year anniversary
    let anniversaryDay = sD;
    if (sM === 2 && sD === 29 && !isLeapYear(nextYear)) {
      anniversaryDay = 28;
    }

    const nextAnniversaryUtc = new Date(Date.UTC(nextYear, sM - 1, anniversaryDay));
    if (nextAnniversaryUtc.getTime() <= nowUtc.getTime()) {
      completedYears += 1;
      lastAnniversaryUtc = nextAnniversaryUtc;
    } else {
      break;
    }
  }

  // Remaining days after the last completed calendar anniversary
  const remainingDays = Math.max(
    0,
    Math.round((nowUtc.getTime() - lastAnniversaryUtc.getTime()) / (1000 * 60 * 60 * 24))
  );

  const yearLabel = completedYears === 1 ? "Year" : "Years";
  const dayLabel = remainingDays === 1 ? "Day" : "Days";

  return {
    status: "active",
    formattedStartDate,
    years: completedYears,
    days: remainingDays,
    totalDays,
    displayMain: `${completedYears} ${yearLabel}, ${remainingDays} ${dayLabel}`,
    displaySub: `${totalDays} Total Days · Started ${formattedStartDate}`,
  };
}
