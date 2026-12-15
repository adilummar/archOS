/**
 * Pure dashboard / project statistic formulas (src/lib/dashboard-stats.ts). Run: .\scripts\predeploy-check.ps1 -Tests test_dashboard_stats.ts
 */
import {
  projectProgress, projectProgressFromCounts, isProjectAtRisk, projectHealth, countOpenPriorityTasks, weekChart, officeDayMinutes, workingDaysBetween,
  expectedMinutesPerPerson, utilizationPct, onTimePct, deltaPoints, openAndOverdue,
} from "./src/lib/dashboard-stats";

let passed = 0, failed = 0;
function assert(c: boolean, m: string) { if (c) { passed++; console.log(`  ✓ ${m}`); } else { failed++; console.error(`  ✗ ${m}`); } }
const TZ = "Asia/Kolkata";
const t = (status: string, extra: object = {}) => ({ status, ...extra });

console.log("=== projectProgress: ONE definition (unassigned counted, cancelled / archived not) ===");
assert(projectProgress([]).pct === null && projectProgress([]).total === 0, "no tasks: pct null (shown as a dash), not 0%");
const p1 = projectProgress([t("completed"), t("done"), t("todo"), t("in_progress"), t("cancelled"), t("todo", { isArchived: true })]);
assert(p1.done === 2 && p1.total === 4 && p1.pct === 50, "2 of 4 counted tasks (cancelled and archived excluded) = 50%");
assert(projectProgress([t("cancelled"), t("cancelled")]).pct === null, "only cancelled tasks: null");
assert(projectProgress([t("approved"), t("blocked", { isBlocked: true })]).pct === 50, "blocked counts as open");
assert(projectProgress([t("completed"), t("weird_status")]).total === 1, "unknown status ignored (same as the Tasks strip)");

console.log("=== projectProgressFromCounts: the SQL-count form of the SAME definition ===");
const cases: Array<Array<[string, number]>> = [[], [["completed", 2], ["todo", 2], ["cancelled", 5]], [["approved", 1], ["blocked", 1], ["weird", 9]], [["cancelled", 3]]];
for (const c of cases) {
  const tasks = c.flatMap(([st, n]) => Array.from({ length: n }, () => t(st)));
  const a1 = projectProgress(tasks), b1 = projectProgressFromCounts(Object.fromEntries(c));
  assert(a1.done === b1.done && a1.total === b1.total && a1.pct === b1.pct, `counts form equals the list form for ${JSON.stringify(c)} (${b1.done}/${b1.total} ${b1.pct})`);
}

console.log("=== at risk / project health ===");
const TODAY = "2026-11-27";
assert(isProjectAtRisk([t("todo", { dueDate: "2026-11-26T06:30:00Z" })], TZ, TODAY) === true, "open task due yesterday: at risk");
assert(isProjectAtRisk([t("completed", { dueDate: "2026-11-20T06:30:00Z" }), t("cancelled", { dueDate: "2026-11-20T06:30:00Z" })], TZ, TODAY) === false, "completed / cancelled overdue dates do not count");
assert(isProjectAtRisk([t("todo", { dueDate: "2026-11-27T06:30:00Z" })], TZ, TODAY) === false, "due today is not overdue");
assert(isProjectAtRisk([t("todo", { dueDate: "2026-11-26T19:00:00Z" })], TZ, TODAY) === false, "26 Nov 19:00 UTC is 27 Nov 00:30 IST = today: not overdue (timezone boundary)");
assert(isProjectAtRisk([t("todo", { dueDate: "2026-11-26T18:00:00Z" })], TZ, TODAY) === true, "26 Nov 18:00 UTC is 26 Nov 23:30 IST: overdue");
const m = new Map<string, any[]>([["a", [t("todo", { dueDate: "2026-11-01T00:00:00Z" })]], ["b", [t("todo")]], ["c", []]]);
const h = projectHealth(["a", "b", "c", "d"], m, TZ, TODAY);
assert(h.active === 4 && h.atRisk === 1 && h.onTrack === 3, "4 active, 1 at risk, 3 on track; a project with no tasks is on track; no 'watch' bucket");

console.log("=== priority tasks ===");
assert(countOpenPriorityTasks([t("todo", { priority: "high" }), t("completed", { priority: "high" }), t("cancelled", { priority: "high" }), t("todo", { priority: "high", isArchived: true }), t("todo", { priority: "medium" })]) === 1, "only OPEN high-priority tasks");

console.log("=== weekChart: Monday to Sunday, firm timezone, no baseline ===");
const empty = weekChart([], TZ, "2026-11-27");
assert(empty.length === 7 && empty[0].day === "Mon" && empty[0].date === "2026-11-23" && empty[6].date === "2026-11-29", "week of Fri 27 Nov 2026 runs Mon 23 to Sun 29");
assert(empty.every((d) => d.due === 0 && d.done === 0), "empty week: all zeros (no fake baseline)");
const wk = weekChart([
  t("todo", { dueDate: "2026-11-24T06:30:00Z" }), t("completed", { dueDate: "2026-11-24T06:30:00Z", completedAt: "2026-11-24T10:00:00Z" }),
  t("completed", { dueDate: "2026-11-10T06:30:00Z", completedAt: "2026-11-25T10:00:00Z" }),
  t("cancelled", { dueDate: "2026-11-24T06:30:00Z" }), t("todo", { dueDate: "2026-11-24T06:30:00Z", isArchived: true }),
  t("todo", { dueDate: "2026-11-30T06:30:00Z" }),
  t("completed", { completedAt: "2026-11-26T19:00:00Z" }),
], TZ, "2026-11-27");
assert(wk[1].due === 2 && wk[1].done === 1, "Tue: 2 due (cancelled and archived excluded), 1 completed that day");
assert(wk[2].due === 0 && wk[2].done === 1, "Wed: a task due earlier but completed Wed counts as done Wed");
assert(wk[4].done === 1, "completedAt 26 Nov 19:00 UTC = Fri 27 Nov 00:30 IST counts on Friday (timezone boundary)");
assert(wk.reduce((s, d) => s + d.due, 0) === 2, "a task due next Monday is outside the week");
const crossMonth = weekChart([t("todo", { dueDate: "2026-12-01T06:30:00Z" })], TZ, "2026-11-30");
assert(crossMonth[0].date === "2026-11-30" && crossMonth[1].date === "2026-12-01" && crossMonth[1].due === 1, "a week crossing a month boundary (30 Nov to 6 Dec)");

console.log("=== expected minutes and utilization (office hours + working days) ===");
assert(officeDayMinutes("09:15", "18:00") === 525, "09:15 to 18:00 = 525 minutes");
assert(officeDayMinutes("09:00", null) === 540, "no end time falls back to 18:00");
assert(officeDayMinutes("18:00", "09:00") === 0, "end before start = 0");
const cal = { workweekDays: [1, 2, 3, 4, 5], saturdayPolicy: "all_off", holidays: [], timezone: TZ };
assert(workingDaysBetween("2026-11-23", "2026-11-27", cal) === 5, "Mon-Fri = 5 working days");
assert(workingDaysBetween("2026-11-23", "2026-11-29", cal) === 5, "a full week with a weekend still 5");
assert(workingDaysBetween("2026-11-28", "2026-11-29", cal) === 0, "Sat-Sun = 0");
assert(workingDaysBetween("2026-11-23", "2026-11-27", { ...cal, holidays: [{ date: "2026-11-25", name: "H" }] }) === 4, "a holiday is not a working day");
assert(workingDaysBetween("2026-11-23", "2026-11-28", { ...cal, workweekDays: [1, 2, 3, 4, 5, 6], saturdayPolicy: "all_working" }) === 6, "Saturday in the workweek with an all-working policy counts Saturday");
assert(workingDaysBetween("2026-11-27", "2026-11-23", cal) === 0, "from after to = 0");
assert(expectedMinutesPerPerson("2026-11-23", "2026-11-25", cal, "09:15", "18:00") === 3 * 525, "3 working days x 525");
assert(utilizationPct(1050, 2100) === 50 && utilizationPct(2200, 2100) === 105, "tracked / expected, rounded, not capped");
assert(utilizationPct(100, 0) === null, "nothing expected: null (no 0%)");

console.log("=== on-time check-ins ===");
assert(onTimePct(["on_time", "on_time", "late", "not_applicable", null, undefined]) === 67, "2 of 3 counted (not_applicable and legacy ignored)");
assert(onTimePct([null, "not_applicable"]) === null && onTimePct([]) === null, "nothing countable: null");
assert(onTimePct(["late", "late"]) === 0 && onTimePct(["on_time"]) === 100, "0% and 100% are real values");
assert(deltaPoints(80, 76) === 4 && deltaPoints(70, 76) === -6, "delta in points");
assert(deltaPoints(null, 70) === null && deltaPoints(70, null) === null, "no delta unless both weeks have a value");

console.log("=== open / overdue per person ===");
const oo = openAndOverdue([
  t("todo", { dueDate: "2026-11-26T06:30:00Z" }), t("in_progress"), t("completed", { dueDate: "2026-11-01T00:00:00Z" }),
  t("cancelled", { dueDate: "2026-11-01T00:00:00Z" }), t("todo", { dueDate: "2026-11-01T00:00:00Z", isArchived: true }),
  t("blocked", { isBlocked: true, dueDate: "2026-11-26T18:00:00Z" }),
], TZ, TODAY);
assert(oo.open === 3 && oo.overdue === 2, "open = todo + in_progress + blocked (3); overdue = the two past-due open ones; completed, cancelled and archived ignored");
assert(openAndOverdue([], TZ, TODAY).open === 0 && openAndOverdue([], TZ, TODAY).overdue === 0, "no tasks: 0 open, 0 overdue");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
