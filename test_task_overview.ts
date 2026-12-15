import { computeTasksOverview, computeStaffWorkload, weekEndSunday, isOverviewBlocked, isOverviewInProgress } from "./src/lib/task-overview";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const TZ = "Asia/Kolkata";
const TODAY = "2026-11-04";
const t = (status: string, dueDate?: string, extra: object = {}) => ({ status, dueDate, ...extra });

console.log("=== TASKS OVERVIEW METRICS ===");

// Empty
const empty = computeTasksOverview([], TZ, TODAY);
assert(empty.total === 0 && empty.overdue === 0 && empty.unclassified === 0, "empty list → all zero");

// Bucketing: every known status once
const all = [
  "todo", "active", "assigned", "future",
  "in_progress", "blocked",
  "review", "submitted_for_review", "revision_requested",
  "completed", "done", "approved",
].map((s) => t(s));
const m = computeTasksOverview(all, TZ, TODAY);
assert(m.todo === 4, "todo bucket = todo/active/assigned/future");
// UPDATED DELIBERATELY (one definition everywhere): "blocked" used to be folded into In progress; it is now its own bucket.
assert(m.inProgress === 1, "in progress bucket = in_progress ONLY (blocked is no longer folded in)");
assert(m.blocked === 1, "blocked bucket = status blocked");
// UPDATED DELIBERATELY (stale since rework was split out earlier): revision_requested is the separate Rework bucket, not In review.
assert(m.inReview === 2, "in review bucket = review/submitted_for_review");
assert(m.rework === 1, "rework bucket = revision_requested");
assert(m.completed === 3, "completed bucket = completed/done/approved");
assert(m.total === all.length, "total counts each task exactly once");
// UPDATED DELIBERATELY: the sum now includes the blocked and rework buckets.
assert(m.total === m.todo + m.inProgress + m.blocked + m.inReview + m.rework + m.completed, "buckets sum exactly to total");

// Exclusions
const ex = computeTasksOverview(
  [t("todo"), t("cancelled", "2026-01-01"), t("todo", "2026-01-01", { isArchived: true }), t("done", undefined, { isArchived: true })],
  TZ, TODAY
);
assert(ex.total === 1 && ex.todo === 1, "cancelled and archived excluded from total");
assert(ex.overdue === 0, "cancelled/archived never overdue");

// Unknown
const unk = computeTasksOverview([t("weird", "2020-01-01"), t("todo")], TZ, TODAY);
assert(unk.unclassified === 1 && unk.total === 1 && unk.overdue === 0, "unknown status excluded from total/overdue, reported as unclassified");

// Overdue
const od = computeTasksOverview(
  [
    t("todo", "2026-11-03"),            // overdue
    t("in_progress", "2026-11-04"),     // due today → not overdue
    t("review", "2026-11-05"),          // future
    t("todo"),                          // no due date
    t("done", "2026-10-01"),            // completed never overdue
    t("approved", "2026-10-01"),
    t("completed", "2026-10-01"),
    t("blocked", "2026-10-30"),         // overdue
  ],
  TZ, TODAY
);
assert(od.overdue === 2, "overdue counts only open tasks due before today");
assert(od.total === 8, "overdue is overlapping — not added to total");

// Timezone: 2026-11-03T19:00Z is 2026-11-04 00:30 in Kolkata → due today (not overdue)
const tzEdge = computeTasksOverview([t("todo", "2026-11-03T19:00:00.000Z")], TZ, TODAY);
assert(tzEdge.overdue === 0, "ISO instant resolves to firm-local date (Kolkata) → due today, not overdue");
// Same instant in UTC is 2026-11-03 → overdue vs 2026-11-04
const tzUtc = computeTasksOverview([t("todo", "2026-11-03T19:00:00.000Z")], "UTC", TODAY);
assert(tzUtc.overdue === 1, "same instant in UTC is previous day → overdue");

// Input not mutated
const input = [t("todo")];
computeTasksOverview(input, TZ, TODAY);
assert(input.length === 1, "input not mutated");


console.log("\n=== BLOCKED: one definition ===");
const bl = computeTasksOverview([
  t("blocked"), t("in_progress", undefined, { isBlocked: true }), t("todo", undefined, { isBlocked: true }), t("review", undefined, { isBlocked: true }),
  t("in_progress"), t("done", undefined, { isBlocked: true }), t("todo"),
], TZ, TODAY);
assert(bl.blocked === 4, "blocked = status blocked OR the isBlocked flag, on tasks that are not completed");
assert(bl.inProgress === 1, "a flagged in_progress task is Blocked, not In progress");
assert(bl.completed === 1 && bl.todo === 1 && bl.inReview === 0, "a completed task with the flag stays Completed; flagged todo / review move to Blocked");
assert(bl.total === 7 && bl.total === bl.todo + bl.inProgress + bl.blocked + bl.inReview + bl.rework + bl.completed, "each task counted exactly once");
assert(isOverviewBlocked({ status: "done", isBlocked: true }) === false && isOverviewBlocked({ status: "cancelled", isBlocked: true }) === false, "completed / cancelled are never blocked");
assert(isOverviewInProgress({ status: "in_progress" }) && !isOverviewInProgress({ status: "in_progress", isBlocked: true }) && !isOverviewInProgress({ status: "blocked" }) && !isOverviewInProgress({ status: "todo" }), "pill helper: in_progress and not blocked");
const sample = [t("in_progress"), t("in_progress", undefined, { isBlocked: true }), t("blocked"), t("todo")];
assert(computeTasksOverview(sample, TZ, TODAY).inProgress === sample.filter((x) => isOverviewInProgress(x)).length, "the card count equals the In progress pill count (same helper)");
assert(computeTasksOverview([t("blocked", "2026-11-01")], TZ, TODAY).overdue === 1, "a blocked task past due is still overdue (overlap)");

console.log("\n=== DUE TODAY / DUE THIS WEEK / ACTIVE / COMPLETION ===");
// 2026-11-04 is a Wednesday: its Monday-to-Sunday week ends Sunday 2026-11-08
assert(weekEndSunday("2026-11-04") === "2026-11-08", "Wednesday 4 Nov -> week ends Sunday 8 Nov");
assert(weekEndSunday("2026-11-08") === "2026-11-08", "a Sunday is its own week end");
assert(weekEndSunday("2026-11-02") === "2026-11-08", "Monday 2 Nov -> Sunday 8 Nov");
assert(weekEndSunday("2026-11-09") === "2026-11-15", "Monday 9 Nov starts the next week");
assert(weekEndSunday("2026-12-30") === "2027-01-03", "week end crosses a year boundary");
assert(weekEndSunday("2028-02-26") === "2028-02-27", "Saturday 26 Feb 2028 -> Sunday 27 Feb");
const wk = computeTasksOverview([
  t("todo", "2026-11-03"),        // yesterday: overdue only
  t("todo", "2026-11-04"),        // today
  t("in_progress", "2026-11-06"), // this week
  t("todo", "2026-11-08"),        // Sunday = last day of the week
  t("todo", "2026-11-09"),        // next Monday: not this week
  t("todo"),                      // no date
  t("done", "2026-11-04"),        // completed: counts nowhere
  t("done", "2026-11-06"),
], TZ, TODAY);
assert(wk.overdue === 1, "overdue = 1 (only the one before today)");
assert(wk.dueToday === 1, "due today = 1 (not overdue, not completed)");
assert(wk.dueThisWeek === 3, "due this week = today + Friday + Sunday = 3 (today included, next Monday excluded)");
assert(wk.dueToday <= wk.dueThisWeek, "due today is part of due this week");
assert(wk.total === 8 && wk.active === 6 && wk.completed === 2, "total 8, active 6, completed 2 (overlaps are never added to the total)");
assert(wk.completionPct === 25, "completion = 2 / 8 = 25%");
// Owner 2026-12-13: a task in review is with the reviewer, so it is not open work, not overdue and not due.
const rv = computeTasksOverview([t("review", "2026-11-01"), t("submitted_for_review", "2026-11-04"), t("revision_requested", "2026-11-01"), t("todo")], TZ, TODAY);
assert(rv.inReview === 2 && rv.active === 2, "in review: counted in inReview, not in active (active = returned + todo)");
assert(rv.overdue === 1 && rv.dueToday === 0 && rv.dueThisWeek === 0, "in review is never overdue or due; returned for changes is (overdue 1)");
assert(rv.total === 4, "in review still counts in the total (progress)");
assert(empty.completionPct === null && empty.active === 0 && empty.dueToday === 0 && empty.dueThisWeek === 0 && empty.blocked === 0, "empty: counts 0 and completion null (shown as a dash)");
assert(computeTasksOverview([t("done")], TZ, TODAY).completionPct === 100, "all done = 100%");
assert(computeTasksOverview([t("todo"), t("todo"), t("done")], TZ, TODAY).completionPct === 33, "1 of 3 rounds to 33%");
assert(computeTasksOverview([t("cancelled"), t("todo", undefined, { isArchived: true })], TZ, TODAY).completionPct === null, "only cancelled / archived: no tasks, no percentage");

console.log("\n=== FIRM TIMEZONE BOUNDARIES ===");
// 2026-11-04T18:30:00Z = 2026-11-05 00:00 in Kolkata, still 2026-11-04 in UTC
const edge = "2026-11-04T18:30:00.000Z";
let k = computeTasksOverview([t("todo", edge)], "Asia/Kolkata", "2026-11-05");
assert(k.dueToday === 1 && k.overdue === 0, "Kolkata: the instant is 5 Nov 00:00 -> due today when today is 5 Nov");
k = computeTasksOverview([t("todo", edge)], "Asia/Kolkata", "2026-11-04");
assert(k.dueToday === 0 && k.dueThisWeek === 1 && k.overdue === 0, "Kolkata: when today is 4 Nov it is due tomorrow (this week), not today");
k = computeTasksOverview([t("todo", edge)], "UTC", "2026-11-04");
assert(k.dueToday === 1, "UTC: the same instant is 4 Nov -> due today when today is 4 Nov");
k = computeTasksOverview([t("todo", edge)], "UTC", "2026-11-05");
assert(k.overdue === 1 && k.dueToday === 0, "UTC: when today is 5 Nov it is overdue");
const sunNight = "2026-11-09T03:30:00.000Z"; // Sunday 8 Nov 22:30 in New York
k = computeTasksOverview([t("todo", sunNight)], "America/New_York", "2026-11-04");
assert(k.dueThisWeek === 1, "New York: Sunday 22:30 local is still this week (UTC would call it next Monday)");
k = computeTasksOverview([t("todo", sunNight)], "UTC", "2026-11-04");
assert(k.dueThisWeek === 0, "UTC: the same instant is Monday 9 Nov -> next week");
k = computeTasksOverview([t("todo", "2026-11-04")], "Asia/Kolkata", "2026-11-04");
assert(k.dueToday === 1, "a plain YYYY-MM-DD date is taken as that calendar day");

console.log("\n=== ROLE SCOPE AND FILTER INTERPLAY (the page narrows the list first; the metrics only count what they are given) ===");
const firm = [
  { id: "1", assigneeId: "staffA", projectId: "P1", status: "in_progress", dueDate: "2026-11-01" },
  { id: "2", assigneeId: "staffA", projectId: "P2", status: "done" },
  { id: "3", assigneeId: "staffB", projectId: "P1", status: "review", dueDate: "2026-11-04" },
  { id: "4", assigneeId: "staffB", projectId: "P3", status: "blocked", dueDate: "2026-11-06" },
  { id: "5", assigneeId: "lead", projectId: "P1", status: "todo", dueDate: "2026-11-20" },
  { id: "6", assigneeId: "staffA", projectId: "P1", status: "cancelled" },
];
const ov = (list: typeof firm) => computeTasksOverview(list, TZ, TODAY);
const own = firm.filter((x) => x.assigneeId === "staffA");
assert(ov(own).total === 2 && ov(own).completed === 1 && ov(own).overdue === 1, "staff scope: only their own tasks (cancelled excluded)");
const leadScope = firm.filter((x) => x.assigneeId === "lead" || x.projectId === "P1");
assert(ov(leadScope).total === 3 && ov(leadScope).inReview === 1, "team lead scope: own tasks plus their project's tasks");
assert(ov(firm).total === 5 && ov(firm).blocked === 1, "admin scope: firm-wide");
assert(ov(firm.filter((x) => x.projectId === "P1")).total === 3, "Project filter narrows the numbers");
assert(ov(firm.filter((x) => x.assigneeId === "staffB")).total === 2, "Team Member filter narrows the numbers");
assert(ov(firm.filter((x) => x.projectId === "P1" && x.assigneeId === "staffB")).inReview === 1, "Project + Team Member combine");
assert(JSON.stringify(ov(firm)) === JSON.stringify(ov(firm)), "same input, same numbers: no hidden dependence on search / priority / pill state");
assert(ov([]).total === 0 && ov([]).completionPct === null, "empty scope: zeros, completion null");
const rows = computeStaffWorkload(firm, TZ, TODAY);
const rA = rows.find((r) => r.assigneeId === "staffA")!, rB = rows.find((r) => r.assigneeId === "staffB")!;
assert(rA.inProgress === 1 && rB.inProgress === 0, "workload rows use the same In progress definition (staffB's blocked task is not In progress)");

// wiring guard: the live project Task tab (components/project/TasksTab.tsx) counts In progress with the shared definition
const tabSrc = require("fs").readFileSync("src/components/project/TasksTab.tsx", "utf8") as string;
assert(/inProgressCount = openTasks\.filter\(\(t\) => isOverviewInProgress\(t\)\)/.test(tabSrc), "project Task tab: In progress count uses isOverviewInProgress");
assert(!/status === "in_progress"\)\.length/.test(tabSrc), "project Task tab: no status-only In progress count left");

console.log(`\nPassed: ${passed}  Failed: ${failed}`);
process.exit(failed ? 1 : 0);
