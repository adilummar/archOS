// Pure test (no database): "today" and displayed dates follow the firm / viewer's calendar day, not the UTC day.
// Between 00:00 and 05:30 IST the UTC date is still yesterday; these checks pin the clock to 00:09 IST on 2026-12-10.
process.env.TZ = "Asia/Kolkata";
import { format, parseISO } from "date-fns";
import { getTodayInTimezone, getDateInTimezone } from "./src/lib/timezone";
import { addDays } from "./src/lib/staff-calendar";

let pass = 0, fail = 0;
const check = (c: unknown, l: string) => { if (c) { pass++; console.log("  PASS  " + l); } else { fail++; console.log("  FAIL  " + l); } };

const FIXED = Date.parse("2026-12-09T18:39:19.731Z"); // 00:09 IST on Thu 10 Dec 2026
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...args: any[]) { if (args.length === 0) super(FIXED); else super(...(args as [any])); }
  static now() { return FIXED; }
}
(globalThis as any).Date = FakeDate;

// staff.service getStaffProfile: today / 30-day window / leave year
check(new Date().toISOString().slice(0, 10) === "2026-12-09", "setup: the UTC date at 00:09 IST is still the 9th (the old bug)");
const today = getTodayInTimezone("Asia/Kolkata");
check(today === "2026-12-10", "firm today in Asia/Kolkata is the 10th");
check(addDays(today, -30) === "2026-11-10", "30-day window starts from the firm day");
check(`${today.slice(0, 4)}-01-01` === "2026-01-01", "leave year comes from the firm day");
const ny = new RealDate(Date.parse("2027-01-01T03:00:00Z")); // 22:00 on Dec 31 in New York
check(getDateInTimezone(ny, "America/New_York") === "2026-12-31", "a firm west of UTC keeps its own day at New Year");

// timezone.getDateInTimezone: a date-only string is already a calendar day and must come back unchanged
check(getDateInTimezone("2026-12-10", "America/New_York") === "2026-12-10", "date-only string unchanged west of UTC (was shifted a day back)");
check(getDateInTimezone("2026-12-10", "Asia/Kolkata") === "2026-12-10", "date-only string unchanged in IST");
check(getDateInTimezone("2026-12-09T18:39:19.731Z", "Asia/Kolkata") === "2026-12-10", "a timestamp still converts to the firm day");

// SiteIssues issue card: re-check / resolved timestamps shown in the viewer's local day (same call as shortDay)
const shortDay = (d: string) => { try { return format(parseISO(d), "MMM d"); } catch { return d; } };
check(shortDay("2026-12-09T18:39:19.731Z") === "Dec 10", "re-check at 00:09 IST shows Dec 10 (showed Dec 9 from the UTC slice)");
check(shortDay("2026-12-09T18:39:19.731Z".slice(0, 10)) === "Dec 9", "control: the old UTC slice gave Dec 9");
check(shortDay("2026-12-11") === "Dec 11", "a due date (date only) still shows its own day");

(globalThis as any).Date = RealDate;
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
