/**
 * Unit tests for src/lib/lateness.ts computeLateness (pure, no DB, no clock).
 * Run: .\scripts\predeploy-check.ps1 -Tests test_lateness.ts
 * or:  npx ts-node --transpile-only -O '{"module":"commonjs","moduleResolution":"node"}' test_lateness.ts
 */
import { computeLateness, type LatenessInput } from "./src/lib/lateness";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

// 2026-11-25 is a Wednesday; 2026-11-28 is the 4th Saturday; 2026-11-29 a Sunday.
const WORKING_CAL = { workweekDays: [1, 2, 3, 4, 5], saturdayPolicy: "all_off", holidays: [] as { date: string; name: string; isRecurring?: boolean }[], timezone: "Asia/Kolkata" };
const base = (over: Partial<LatenessInput> = {}): LatenessInput => ({
  checkIn: new Date("2026-11-25T03:45:00Z"), // 09:15:00 IST
  localDate: "2026-11-25",
  timeZone: "Asia/Kolkata",
  officeStartTime: "09:15",
  graceMinutes: 0,
  calendar: WORKING_CAL,
  hasApprovedLeave: false,
  ...over,
});
const at = (iso: string, over: Partial<LatenessInput> = {}) => computeLateness(base({ checkIn: new Date(iso), ...over }));

console.log("=== working day, boundaries ===");
assert(at("2026-11-25T03:45:00Z").lateStatus === "on_time", "exactly 09:15:00 => on_time");
assert(at("2026-11-25T03:45:00Z").lateMinutes === 0 && at("2026-11-25T03:45:00Z").lateReason === null, "on_time => 0 minutes, no reason");
assert(at("2026-11-25T03:45:01Z").lateStatus === "late" && at("2026-11-25T03:45:01Z").lateMinutes === 1, "09:15:01 => late, 1 minute (rounded up)");
assert(at("2026-11-25T04:15:00Z").lateMinutes === 30, "09:45:00 => 30 minutes late");
assert(at("2026-11-25T03:00:00Z").lateStatus === "on_time", "early arrival 08:30 => on_time");

console.log("=== grace ===");
assert(at("2026-11-25T03:55:00Z", { graceMinutes: 10 }).lateStatus === "on_time", "grace 10: 09:25:00 on_time (edge)");
const g = at("2026-11-25T03:55:01Z", { graceMinutes: 10 });
assert(g.lateStatus === "late" && g.lateMinutes === 11, "grace 10: 09:25:01 late, minutes counted from OFFICE START (11), not from grace end");
assert(g.lateGraceMinutesApplied === 10 && g.lateOfficeStartTime === "09:15", "snapshot of grace and start time returned");
assert(at("2026-11-25T03:45:01Z", { graceMinutes: -3 }).lateGraceMinutesApplied === 0, "negative grace stored as 0");
assert(at("2026-11-25T03:45:01Z", { graceMinutes: 2.9 }).lateGraceMinutesApplied === 2, "fractional grace floored");
assert(at("2026-11-25T03:45:01Z", { officeStartTime: "garbage" }).lateOfficeStartTime === "09:15", "invalid start time falls back to 09:15");

console.log("=== weekend / weekly off ===");
const sat = at("2026-11-28T06:00:00Z", { localDate: "2026-11-28" }); // 11:30 IST on a Saturday (all_off)
assert(sat.lateStatus === "not_applicable" && sat.lateReason === "weekend" && sat.lateMinutes === 0, "Saturday (all_off) => not_applicable / weekend, even at 11:30");
assert(at("2026-11-29T06:00:00Z", { localDate: "2026-11-29" }).lateReason === "weekend", "Sunday => weekend");
assert(at("2026-11-28T06:00:00Z", { localDate: "2026-11-28", calendar: { ...WORKING_CAL, saturdayPolicy: "all_working", workweekDays: [1, 2, 3, 4, 5, 6] } }).lateStatus === "late", "Saturday with all_working => a normal working day, 11:30 is late");
assert(at("2026-11-28T06:00:00Z", { localDate: "2026-11-28", calendar: { ...WORKING_CAL, saturdayPolicy: "second_fourth_off", workweekDays: [1, 2, 3, 4, 5, 6] } }).lateReason === "weekend", "4th Saturday under second_fourth_off => weekend");
assert(at("2026-11-28T06:00:00Z", { localDate: "2026-11-28", calendar: { ...WORKING_CAL, saturdayPolicy: "first_third_off", workweekDays: [1, 2, 3, 4, 5, 6] } }).lateStatus === "late", "4th Saturday under first_third_off => working day (late at 11:30)");
assert(at("2026-11-25T06:00:00Z", { calendar: { ...WORKING_CAL, workweekDays: [1, 2, 4, 5] } }).lateReason === "weekend", "custom workweek without Wednesday => weekly off");

console.log("=== holiday ===");
const hol = { ...WORKING_CAL, holidays: [{ date: "2026-11-25", name: "Local Festival" }] };
assert(at("2026-11-25T06:00:00Z", { calendar: hol }).lateReason === "holiday", "firm holiday => not_applicable / holiday");
const rec = { ...WORKING_CAL, holidays: [{ date: "2020-11-25", name: "Anniversary", isRecurring: true }] };
assert(at("2026-11-25T06:00:00Z", { calendar: rec }).lateReason === "holiday", "recurring holiday matches month/day in another year");
assert(at("2026-11-25T06:00:00Z", { calendar: { ...WORKING_CAL, holidays: [{ date: "2020-11-25", name: "One-off" }] } }).lateStatus === "late", "non-recurring holiday of another year does not apply");
assert(at("2026-11-28T06:00:00Z", { localDate: "2026-11-28", calendar: { ...WORKING_CAL, holidays: [{ date: "2026-11-28", name: "Fest" }] } }).lateReason === "holiday", "holiday AND weekend => holiday wins (firm-level, listed first)");

console.log("=== approved leave ===");
const lv = at("2026-11-25T06:00:00Z", { hasApprovedLeave: true });
assert(lv.lateStatus === "not_applicable" && lv.lateReason === "approved_leave" && lv.lateMinutes === 0, "approved leave on a working day => not_applicable / approved_leave");
assert(at("2026-11-28T06:00:00Z", { localDate: "2026-11-28", hasApprovedLeave: true }).lateReason === "weekend", "leave on a weekend => weekend wins (firm-level reason first)");
assert(at("2026-11-25T06:00:00Z", { calendar: hol, hasApprovedLeave: true }).lateReason === "holiday", "leave on a holiday => holiday wins");
assert(at("2026-11-25T06:00:00Z", { hasApprovedLeave: false }).lateStatus === "late", "no leave => late");

console.log("=== timezone / DST ===");
const NY = { timeZone: "America/New_York", localDate: "2026-03-09" }; // Monday after spring-forward (EDT, UTC-4): 09:15 = 13:15Z
const nyCal = { ...WORKING_CAL, timezone: "America/New_York" };
assert(at("2026-03-09T13:15:00Z", { ...NY, calendar: nyCal }).lateStatus === "on_time", "NY 03-09 (EDT) 13:15:00Z = 09:15:00 local => on_time");
assert(at("2026-03-09T13:15:01Z", { ...NY, calendar: nyCal }).lateStatus === "late", "NY 03-09 13:15:01Z => late");
const NY2 = { timeZone: "America/New_York", localDate: "2026-11-02" }; // Monday after fall-back (EST, UTC-5): 09:15 = 14:15Z
assert(at("2026-11-02T14:15:00Z", { ...NY2, calendar: nyCal }).lateStatus === "on_time", "NY 11-02 (EST) 14:15:00Z = 09:15:00 local => on_time");
assert(at("2026-11-02T13:15:30Z", { ...NY2, calendar: nyCal }).lateStatus === "on_time", "NY 11-02: 13:15:30Z is 08:15 local => on_time (no stale DST offset)");
assert(at("2026-11-02T14:16:00Z", { ...NY2, calendar: nyCal }).lateMinutes === 1, "NY 11-02 14:16:00Z => 1 minute late");

console.log("=== output shape satisfies the DB CHECK constraint ===");
const samples = [at("2026-11-25T03:45:00Z"), at("2026-11-25T05:00:00Z"), at("2026-11-28T06:00:00Z", { localDate: "2026-11-28" }), at("2026-11-25T06:00:00Z", { hasApprovedLeave: true }), at("2026-11-25T06:00:00Z", { calendar: hol })];
const ok = (r: ReturnType<typeof computeLateness>) =>
  (r.lateStatus === "late" && r.lateMinutes >= 1 && r.lateReason === null) ||
  (r.lateStatus === "on_time" && r.lateMinutes === 0 && r.lateReason === null) ||
  (r.lateStatus === "not_applicable" && r.lateMinutes === 0 && ["weekend", "holiday", "approved_leave"].includes(r.lateReason as string));
assert(samples.every(ok), "every sample result is a valid (status, minutes, reason) combination");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
