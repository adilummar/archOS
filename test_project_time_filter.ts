/**
 * Unit tests for src/lib/project-time-filter.ts (pure, no DB): period resolution, inclusive bounds, missing dates,
 * firm-timezone date of a timestamp, custom ranges.
 * Run: npx ts-node --compiler-options "{\"module\":\"CommonJS\",\"moduleResolution\":\"node\"}" test_project_time_filter.ts
 */
import { resolvePeriod, inRange, projectDateOf, filterProjectsByTime } from "./src/lib/project-time-filter";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}
const r = (p: Parameters<typeof resolvePeriod>[0], today: string, c?: { from?: string; to?: string }) => JSON.stringify(resolvePeriod(p, today, c));

console.log("=== resolvePeriod (today = Fri 2026-12-04) ===");
assert(r("all", "2026-12-04") === "null", "Any time = no filter");
assert(r("this_week", "2026-12-04") === JSON.stringify({ from: "2026-11-30", to: "2026-12-06" }), "this week is Mon-Sun, crossing a month boundary");
assert(r("this_week", "2026-12-06") === JSON.stringify({ from: "2026-11-30", to: "2026-12-06" }), "a Sunday belongs to the week that ends on it");
assert(r("this_week", "2026-11-30") === JSON.stringify({ from: "2026-11-30", to: "2026-12-06" }), "a Monday starts its own week");
assert(r("last_week", "2026-12-04") === JSON.stringify({ from: "2026-11-23", to: "2026-11-29" }), "last week");
assert(r("this_month", "2026-12-04") === JSON.stringify({ from: "2026-12-01", to: "2026-12-31" }), "this month (31 days)");
assert(r("this_month", "2028-02-10") === JSON.stringify({ from: "2028-02-01", to: "2028-02-29" }), "this month in a leap February");
assert(r("this_month", "2027-02-10") === JSON.stringify({ from: "2027-02-01", to: "2027-02-28" }), "this month in a normal February");
assert(r("last_month", "2026-12-04") === JSON.stringify({ from: "2026-11-01", to: "2026-11-30" }), "last month");
assert(r("last_month", "2027-01-15") === JSON.stringify({ from: "2026-12-01", to: "2026-12-31" }), "last month across the year boundary");
assert(r("this_quarter", "2026-12-04") === JSON.stringify({ from: "2026-10-01", to: "2026-12-31" }), "Q4");
assert(r("this_quarter", "2026-01-01") === JSON.stringify({ from: "2026-01-01", to: "2026-03-31" }), "Q1");
assert(r("this_quarter", "2026-06-30") === JSON.stringify({ from: "2026-04-01", to: "2026-06-30" }), "Q2 last day");
assert(r("this_year", "2026-12-04") === JSON.stringify({ from: "2026-01-01", to: "2026-12-31" }), "this year");
assert(r("last_30", "2026-12-04") === JSON.stringify({ from: "2026-11-04", to: "2026-12-04" }), "last 30 days");
assert(r("next_30", "2026-12-04") === JSON.stringify({ from: "2026-12-04", to: "2027-01-03" }), "next 30 days (crosses the year)");

console.log("=== custom range ===");
assert(r("custom", "2026-12-04", { from: "2026-10-01", to: "2026-10-31" }) === JSON.stringify({ from: "2026-10-01", to: "2026-10-31" }), "both ends");
assert(r("custom", "2026-12-04", { from: "2026-10-01" }) === JSON.stringify({ from: "2026-10-01", to: null }), "open end (from only)");
assert(r("custom", "2026-12-04", { to: "2026-10-31" }) === JSON.stringify({ from: null, to: "2026-10-31" }), "open start (to only)");
assert(r("custom", "2026-12-04", {}) === "null" && r("custom", "2026-12-04") === "null", "nothing entered = no filter yet");
assert(r("custom", "2026-12-04", { from: "garbage", to: "" }) === "null", "invalid / empty dates are ignored");
assert(r("custom", "2026-12-04", { from: "2026-10-31", to: "2026-10-01" }) === JSON.stringify({ from: "2026-10-01", to: "2026-10-31" }), "reversed bounds are swapped");

console.log("=== inRange ===");
const oct = { from: "2026-10-01", to: "2026-10-31" };
assert(inRange("2026-10-01", oct) && inRange("2026-10-31", oct), "bounds are inclusive");
assert(!inRange("2026-09-30", oct) && !inRange("2026-11-01", oct), "outside the bounds");
assert(!inRange("", oct), "no date is never inside a range");
assert(inRange("2020-01-01", { from: null, to: "2026-10-31" }) && !inRange("2026-11-01", { from: null, to: "2026-10-31" }), "open-start range");
assert(inRange("2099-01-01", { from: "2026-10-01", to: null }) && !inRange("2026-09-30", { from: "2026-10-01", to: null }), "open-end range");

console.log("=== projectDateOf / filterProjectsByTime ===");
// 2026-12-03T20:00:00Z is already 2026-12-04 01:30 in Asia/Kolkata (UTC+5:30) but still 12-03 in UTC.
const p1 = { id: "p1", createdAt: "2026-12-03T20:00:00.000Z", startDate: "2026-11-30T00:00:00.000Z", expectedEndDate: "2027-03-15T00:00:00.000Z", actualEndDate: null };
const p2 = { id: "p2", createdAt: "2026-10-10T05:00:00.000Z", startDate: null, expectedEndDate: null, actualEndDate: "2026-11-20T00:00:00.000Z" };
assert(projectDateOf(p1, "created", "Asia/Kolkata") === "2026-12-04", "created uses the FIRM timezone (IST day, not the UTC day)");
assert(projectDateOf(p1, "created", "UTC") === "2026-12-03", "same instant in UTC is the previous day");
assert(projectDateOf(p1, "start", "Asia/Kolkata") === "2026-11-30" && projectDateOf(p1, "deadline", "Asia/Kolkata") === "2027-03-15", "start and deadline");
assert(projectDateOf(p2, "start", "Asia/Kolkata") === "" && projectDateOf(p2, "completed", "Asia/Kolkata") === "2026-11-20", "missing date = empty string, completed = actualEndDate");
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).join(",");
assert(ids(filterProjectsByTime([p1, p2], "created", null, "Asia/Kolkata")) === "p1,p2", "null range keeps every project, including ones with no date");
assert(ids(filterProjectsByTime([p1, p2], "created", resolvePeriod("this_month", "2026-12-04"), "Asia/Kolkata")) === "p1", "created this month");
assert(ids(filterProjectsByTime([p1, p2], "deadline", resolvePeriod("this_year", "2026-12-04"), "Asia/Kolkata")) === "", "deadline this year: p1 is next year, p2 has no deadline (excluded)");
assert(ids(filterProjectsByTime([p1, p2], "deadline", resolvePeriod("custom", "2026-12-04", { from: "2027-01-01" }), "Asia/Kolkata")) === "p1", "deadline from 2027-01-01 (open end)");
assert(ids(filterProjectsByTime([p1, p2], "completed", resolvePeriod("last_month", "2026-12-04"), "Asia/Kolkata")) === "p2", "completed last month");
assert(ids(filterProjectsByTime([p1, p2], "start", resolvePeriod("this_week", "2026-12-04"), "Asia/Kolkata")) === "p1", "start this week (a project with no start date is excluded)");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
