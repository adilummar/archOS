/**
 * Unit tests for isCheckInLate / getSecondsOfDayInTimezone in src/lib/timezone.ts (pure, no DB).
 * Run: npx ts-node --transpile-only --compiler-options '{"module":"CommonJS"}' test_late_check_in.ts
 */
import { isCheckInLate, getSecondsOfDayInTimezone } from "./src/lib/timezone";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}
const late = (iso: string, tz: string, start = "09:15", grace = 0) => isCheckInLate(iso, tz, start, grace);

const KOL = "Asia/Kolkata"; // UTC+05:30, no DST. 09:15 IST = 03:45 UTC
console.log("=== boundary: exactly start time (Kolkata, grace 0) ===");
assert(late("2026-11-25T03:44:59Z", KOL).isLate === false, "09:14:59 on time");
assert(late("2026-11-25T03:45:00Z", KOL).isLate === false, "09:15:00 exactly on time");
assert(late("2026-11-25T03:45:01Z", KOL).isLate === true, "09:15:01 is late (to the second)");
assert(late("2026-11-25T03:45:59Z", KOL).isLate === true, "09:15:59 is late (old code said on time)");
assert(late("2026-11-25T03:45:00Z", KOL).minutesLate === 0, "on time => 0 minutes late");
assert(late("2026-11-25T03:45:01Z", KOL).minutesLate === 1, "09:15:01 => 1 minute (rounded up)");
assert(late("2026-11-25T03:46:00Z", KOL).minutesLate === 1, "09:16:00 => 1 minute");
assert(late("2026-11-25T03:46:01Z", KOL).minutesLate === 2, "09:16:01 => 2 minutes (rounded up)");
assert(late("2026-11-25T04:45:00Z", KOL).minutesLate === 60, "10:15:00 => 60 minutes");

console.log("=== grace period ===");
assert(late("2026-11-25T03:55:00Z", KOL, "09:15", 10).isLate === false, "grace 10: 09:25:00 on time (edge)");
assert(late("2026-11-25T03:55:01Z", KOL, "09:15", 10).isLate === true, "grace 10: 09:25:01 late");
assert(late("2026-11-25T03:55:01Z", KOL, "09:15", 10).minutesLate === 11, "grace 10: minutesLate measured from office start (not grace end), rounded up");
assert(late("2026-11-25T03:45:01Z", KOL, "09:15", 10).isLate === false, "grace 10: 09:15:01 on time");
assert(late("2026-11-25T03:45:01Z", KOL, "09:15", -5).isLate === true, "negative grace is treated as 0");
assert(late("2026-11-25T03:45:01Z", KOL, "09:15", NaN).isLate === true, "NaN grace is treated as 0");

console.log("=== other start times ===");
assert(late("2026-11-25T03:30:00Z", KOL, "09:00").isLate === false, "start 09:00: 09:00:00 IST (03:30Z) exactly on time");
assert(late("2026-11-25T03:30:01Z", KOL, "09:00").isLate === true, "start 09:00: 09:00:01 IST late");
assert(late("2026-11-25T03:30:01Z", KOL, "").isLate === false, "empty start time falls back to 09:15 (09:00:01 is on time)");

console.log("=== timezone and DST (America/New_York) ===");
const NY = "America/New_York";
// Spring forward 2026-03-08 (02:00 EST -> 03:00 EDT). 09:15 local on 03-07 is EST (UTC-5) = 14:15Z; on 03-08 EDT (UTC-4) = 13:15Z.
assert(late("2026-03-07T14:15:00Z", NY).isLate === false, "03-07 (EST) 09:15:00 local on time");
assert(late("2026-03-07T14:15:01Z", NY).isLate === true, "03-07 (EST) 09:15:01 local late");
assert(late("2026-03-08T13:15:00Z", NY).isLate === false, "03-08 (EDT, day DST starts) 09:15:00 local on time");
assert(late("2026-03-08T13:15:01Z", NY).isLate === true, "03-08 (EDT) 09:15:01 local late");
assert(late("2026-03-08T14:15:00Z", NY).isLate === true, "03-08: 14:15Z is 10:15 EDT => late (a fixed UTC offset would call it on time)");
// Fall back 2026-11-01 (02:00 EDT -> 01:00 EST). 09:15 local on 10-31 is EDT = 13:15Z; on 11-01 EST = 14:15Z.
assert(late("2026-10-31T13:15:00Z", NY).isLate === false, "10-31 (EDT) 09:15:00 local on time");
assert(late("2026-11-01T14:15:00Z", NY).isLate === false, "11-01 (EST, day DST ends) 09:15:00 local on time");
assert(late("2026-11-01T14:15:01Z", NY).isLate === true, "11-01 (EST) 09:15:01 local late");
assert(late("2026-11-01T13:15:01Z", NY).isLate === false, "11-01: 13:15:01Z is 08:15 EST => on time");
assert(getSecondsOfDayInTimezone("2026-11-01T05:30:00Z", NY) === 1 * 3600 + 30 * 60, "11-01 05:30Z is 01:30 local (ambiguous hour resolves by instant)");

console.log("=== same instant, different firms ===");
assert(late("2026-11-25T03:45:01Z", KOL).isLate === true && late("2026-11-25T03:45:01Z", "UTC").isLate === false, "03:45:01Z is late in Kolkata but on time in UTC");
assert(getSecondsOfDayInTimezone("2026-11-25T18:30:00Z", KOL) === 0, "midnight IST (18:30Z) => 0 seconds of day");
assert(late("2026-11-25T18:29:59Z", KOL).isLate === true, "23:59:59 IST is late");
assert(late("2026-11-25T18:30:00Z", KOL).isLate === false, "00:00:00 IST (next local day) is not late");

console.log("=== robustness ===");
assert(late("not-a-date", KOL).isLate === false && late("not-a-date", KOL).checkInFormatted === "—", "invalid date => not late, '—'");
assert(late("2026-11-25T04:00:00Z", "Not/AZone").isLate === false, "invalid timezone => not late (never throws)");
assert(isCheckInLate(new Date("2026-11-25T03:45:01Z"), KOL, "09:15", 0).isLate === true, "accepts Date objects");
assert(typeof late("2026-11-25T03:45:01Z", KOL).isLate === "boolean", "isLate is a real boolean");

console.log("=== regression: callers used (time, startTime, timeZone) and a truthy object ===");
const swapped = isCheckInLate("2026-11-25T03:30:00Z", "09:15" as unknown as string, KOL as unknown as string);
assert(typeof swapped === "object" && swapped.isLate === false, "the result is an object: `if (result)` is always true, callers must read .isLate");
assert(late("2026-11-25T03:30:00Z", KOL).isLate === false, "09:00 IST on time with the correct argument order");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
