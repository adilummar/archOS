/**
 * Unit tests for src/lib/my-work.ts (pure): pending-task grouping and order, next up, week summary, review feedback, week minutes,
 * upcoming events / leave / holidays, firm-timezone boundaries, removed-member and empty states.
 * Run: .\scripts\predeploy-check.ps1 -Tests test_my_work.ts
 */
import {
  groupPendingTasks, pendingGroupOf, pickNextUp, summarizeMyWork, latestReviewFeedback, sumWeekWorkMinutes, weekStartMonday,
  upcomingEventsFor, nextEventByProject, upcomingApprovedLeave, upcomingHolidays, PENDING_GROUP_ORDER, type MyWorkTask,
} from "./src/lib/my-work";

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ ${msg}`); } }

const TZ = "Asia/Kolkata";
const TODAY = "2026-11-04"; // Wednesday; its Monday-to-Sunday week is 2 Nov .. 8 Nov
const t = (id: string, status: string, dueDate?: string | null, extra: Partial<MyWorkTask> = {}): MyWorkTask => ({ id, title: "Task " + id, status, dueDate, ...extra });
const ids = (list: MyWorkTask[]) => list.map((x) => x.id).sort().join(",");

console.log("\n[1] group precedence: a task is listed once, under the first group that fits");
const tasks: MyWorkTask[] = [
  t("od", "in_progress", "2026-11-02"),                   // overdue
  t("od-review", "review", "2026-11-01"),                 // overdue beats the review status
  t("today", "todo", "2026-11-04"),                       // due today
  t("rw", "revision_requested"),                          // sent back, no date
  t("rw-today", "revision_requested", "2026-11-04"),      // due today beats rework
  t("bl", "blocked"),                                     // blocked by status
  t("bl-flag", "in_progress", null, { isBlocked: true }), // blocked by flag
  t("bl-week", "blocked", "2026-11-06"),                  // blocked beats due this week
  t("wk", "todo", "2026-11-08"),                          // Sunday = still this week
  t("rw-week", "revision_requested", "2026-11-06"),       // rework beats due this week
  t("next-mon", "todo", "2026-11-09"),                    // next week: plain not started
  t("ip", "in_progress"),                                 // in progress, no urgency
  t("rev", "submitted_for_review"),                       // waiting for review
  t("ns", "assigned"),                                    // not started
  t("done", "completed"), t("done2", "approved", "2026-10-01"), t("cx", "cancelled", "2026-10-01"),
  t("arch", "todo", "2026-10-01", { isArchived: true }), t("weird", "mystery", "2026-10-01"),
];
const groups = groupPendingTasks(tasks, TZ, TODAY);
const by = Object.fromEntries(groups.map((g) => [g.id, ids(g.tasks)]));
assert(JSON.stringify(groups.map((g) => g.id)) === JSON.stringify(PENDING_GROUP_ORDER), "all eight groups present, in the agreed order");
assert(by.overdue === "od,od-review", "overdue: overdue beats the review status");
assert(by.due_today === "rw-today,today", "due today: beats rework");
assert(by.rework === "rw,rw-week", "sent back: beats due this week");
assert(by.blocked === "bl,bl-flag,bl-week", "blocked: status blocked and the isBlocked flag; beats due this week");
assert(by.due_week === "wk", "due this week: Sunday included");
assert(by.in_progress === "ip", "in progress (no urgency)");
assert(by.in_review === "rev", "waiting for review");
assert(by.not_started === "next-mon,ns", "not started: next Monday is NOT this week");
const flat = groups.flatMap((g) => g.tasks.map((x) => x.id));
assert(new Set(flat).size === flat.length, "no task appears twice");
assert(!flat.some((id) => ["done", "done2", "cx", "arch", "weird"].includes(id)), "completed, cancelled, archived and unknown-status tasks are never listed");
assert(flat.length === 14, "every open task is listed exactly once (14)");
assert(pendingGroupOf(t("x", "completed", "2020-01-01"), TZ, TODAY) === null, "a finished task is never overdue / pending");

console.log("\n[2] ordering inside a group: priority, then due date, then title");
const ord = groupPendingTasks([
  t("c", "todo", "2026-11-02", { priority: "low" }), t("a", "todo", "2026-11-03", { priority: "high" }), t("b", "todo", "2026-11-01", { priority: "normal" }),
  t("d", "todo", "2026-11-01", { priority: "normal", title: "Alpha" }),
], TZ, TODAY)[0];
assert(ord.tasks.map((x) => x.id).join(",") === "a,d,b,c", "high first; same priority -> earlier due; tie -> title (Alpha before Task b); low last");
assert(groupPendingTasks([t("p", "todo", "2026-11-01"), t("q", "todo", "2026-11-01")], TZ, TODAY)[0].tasks.map((x) => x.id).join(",") === "p,q", "fully tied tasks fall back to a stable order");

console.log("\n[3] firm-timezone boundaries (due today / this week / overdue)");
// 2026-11-04T18:30Z = 5 Nov 00:00 in Kolkata, still 4 Nov in UTC
const edge = "2026-11-04T18:30:00.000Z";
assert(pendingGroupOf(t("e", "todo", edge), "Asia/Kolkata", "2026-11-05") === "due_today", "Kolkata: that instant is due today when today is 5 Nov");
assert(pendingGroupOf(t("e", "todo", edge), "Asia/Kolkata", "2026-11-04") === "due_week", "Kolkata: when today is 4 Nov it is tomorrow -> this week");
assert(pendingGroupOf(t("e", "todo", edge), "UTC", "2026-11-05") === "overdue", "UTC: the same instant is 4 Nov -> overdue on 5 Nov");
assert(pendingGroupOf(t("s", "todo", "2026-11-09T03:30:00.000Z"), "America/New_York", TODAY) === "due_week", "New York: Sunday 22:30 local is still this week");
assert(pendingGroupOf(t("s", "todo", "2026-11-09T03:30:00.000Z"), "UTC", TODAY) === "not_started", "UTC: the same instant is next Monday -> not this week");
assert(weekStartMonday("2026-11-04") === "2026-11-02" && weekStartMonday("2026-11-08") === "2026-11-02" && weekStartMonday("2026-11-09") === "2026-11-09" && weekStartMonday("2027-01-01") === "2026-12-28", "week starts on Monday (Sunday belongs to the week before; year boundary)");

console.log("\n[4] next up");
const nu = (list: MyWorkTask[], running?: string | null) => pickNextUp(list, TZ, TODAY, running)?.id ?? null;
assert(nu([t("a", "todo", "2026-11-09", { priority: "high" }), t("b", "todo", "2026-11-02", { priority: "low" })]) === "b", "an overdue task beats a higher-priority later one");
assert(nu([t("a", "todo", "2026-11-04", { priority: "low" }), t("b", "revision_requested")]) === "a", "due today beats sent back");
assert(nu([t("a", "todo", "2026-11-08", { priority: "low" }), t("b", "revision_requested")]) === "b", "sent back beats a later task");
assert(nu([t("a", "todo", "2026-11-20", { priority: "high" }), t("b", "todo", "2026-11-10", { priority: "high" })]) === "b", "otherwise priority then the earlier due date");
assert(nu([t("run", "in_progress", "2026-11-01"), t("b", "todo", "2026-11-20")], "run") === "b", "the task already running is not 'next up'");
assert(nu([t("bl", "blocked", "2026-11-01"), t("bf", "in_progress", "2026-11-01", { isBlocked: true }), t("rev", "review", "2026-11-01"), t("ok", "todo", "2026-11-30")]) === "ok", "blocked, flagged and in-review tasks are not startable");
assert(nu([t("done", "completed"), t("cx", "cancelled")]) === null && nu([]) === null, "nothing to start -> null");

console.log("\n[5] summary (the caller's own numbers)");
const mine = [
  t("a", "todo", "2026-11-03"), t("b", "in_progress", "2026-11-04"), t("c", "review", "2026-11-06"), t("d", "blocked"),
  t("e", "completed", null, { completedAt: "2026-11-03T05:00:00.000Z" }),      // this week
  t("f", "done", null, { completedAt: "2026-11-01T05:00:00.000Z" }),           // Sunday last week
  t("g", "approved", null, { completedAt: "2026-11-02T18:30:00.000Z" }),       // = Tue 3 Nov 00:00 Kolkata: this week
  t("h", "completed", null, { completedAt: "2026-11-01T19:00:00.000Z" }),      // = Mon 2 Nov 00:30 Kolkata: this week (UTC would say Sunday)
  t("x", "cancelled", null, { completedAt: "2026-11-03T05:00:00.000Z" }),
];
const sm = summarizeMyWork(mine, TZ, TODAY);
assert(sm.active === 4 && sm.completed === 4 && sm.total === 8, "active 4, completed 4, total 8 (cancelled excluded)");
assert(sm.doneThisWeek === 3, "done this week = 3 (firm-local dates: the Monday-00:30 one counts, last Sunday's does not)");
assert(sm.completionPct === 50, "completion 50%");
assert(sm.overdue === 1 && sm.dueToday === 1 && sm.blocked === 1 && sm.inReview === 1, "overdue / due today / blocked / in review follow the shared definitions");
assert(summarizeMyWork([], TZ, TODAY).completionPct === null && summarizeMyWork([], TZ, TODAY).doneThisWeek === 0, "empty: zero and no percentage");

console.log("\n[6] reviewer feedback");
const fb = latestReviewFeedback([
  t("a", "revision_requested", null, { reviewCycles: [{ remark: "  Fix the section lines  ", statusRequested: "revision_requested", createdAt: "2026-11-03T10:00:00Z" }] }),
  t("b", "completed", null, { reviewCycles: [{ remark: "Looks good", statusRequested: "approved", createdAt: "2026-11-04T10:00:00Z" }] }),
  t("c", "todo", null, { reviewCycles: [{ remark: "   ", statusRequested: "approved", createdAt: "2026-11-05T10:00:00Z" }] }),
  t("d", "todo", null, { reviewCycles: [] }), t("e", "todo"),
  t("f", "cancelled", null, { reviewCycles: [{ remark: "x", statusRequested: "approved", createdAt: "2026-11-06T10:00:00Z" }] }),
  t("g", "todo", null, { reviewCycles: [{ remark: "odd", statusRequested: "pending", createdAt: "2026-11-06T10:00:00Z" }] }),
], 3);
assert(fb.length === 2 && fb[0].taskId === "b" && fb[1].taskId === "a", "newest first; blank remarks, empty cycles, cancelled tasks and unknown outcomes are dropped");
assert(fb[1].remark === "Fix the section lines" && fb[1].outcome === "revision_requested", "remark is trimmed and keeps its outcome");
assert(latestReviewFeedback([], 3).length === 0, "empty list");

console.log("\n[7] week worked minutes (own attendance sessions)");
const sess = [
  { date: "2026-11-01", effectiveWorkMinutes: 480 }, // last Sunday
  { date: "2026-11-02", effectiveWorkMinutes: 300 }, { date: "2026-11-03", effectiveWorkMinutes: 420, totalWorkMinutes: 400 },
  { date: "2026-11-04", totalWorkMinutes: 60 },       // falls back to the stored total
  { date: "2026-11-05", effectiveWorkMinutes: 999 },  // after today: ignored
  { date: "2026-11-04", effectiveWorkMinutes: null, totalWorkMinutes: null },
];
assert(sumWeekWorkMinutes(sess, TODAY) === 780, "Monday to today only (300 + 420 + 60), last Sunday and future rows ignored");
assert(sumWeekWorkMinutes([], TODAY) === 0, "no sessions: 0");

console.log("\n[8] upcoming meetings / site visits where I am invited");
const NOW = new Date("2026-11-04T06:00:00.000Z").getTime();
const ev = (id: string, status: string, startsAt: string, att: string[], project = "P1") => ({ id, projectId: project, projectName: "Project " + project, title: "Ev " + id, date: startsAt.slice(0, 10), time: "10:00", startsAt, status, attendees: att.map((userId) => ({ userId })) });
const events = [
  ev("m1", "scheduled", "2026-11-06T05:00:00Z", ["me", "x"]), ev("m2", "scheduled", "2026-11-05T05:00:00Z", ["me"], "P2"),
  ev("m3", "scheduled", "2026-11-05T05:00:00Z", ["other"]),           // not invited
  ev("m4", "held", "2026-11-05T05:00:00Z", ["me"]), ev("m5", "cancelled", "2026-11-05T05:00:00Z", ["me"]), // not scheduled
  ev("m6", "scheduled", "2026-11-03T05:00:00Z", ["me"]),               // already past (overdue)
  ev("m7", "scheduled", "2026-11-07T05:00:00Z", ["me"], "P1"),
];
const up = upcomingEventsFor(events, "meeting", "me", NOW, 5);
assert(up.map((e) => e.id).join(",") === "m2,m1,m7", "only scheduled, future, invited; soonest first");
assert(upcomingEventsFor(events, "meeting", "me", NOW, 2).length === 2, "limit applied");
assert(upcomingEventsFor(events, "siteVisit", "nobody", NOW).length === 0 && upcomingEventsFor([], "meeting", "me", NOW).length === 0, "not invited / empty: nothing");
const nb = nextEventByProject(up);
assert(nb.get("P1")?.id === "m1" && nb.get("P2")?.id === "m2" && nb.size === 2, "next event per project = the soonest one");
assert(!("expenseNote" in up[0]), "the shaped event carries no expense note field");

console.log("\n[9] approved leave and holidays");
const leave = [
  { id: "l1", type: "annual", startDate: "2026-11-10", endDate: "2026-11-12", status: "approved" },
  { id: "l2", type: "sick", startDate: "2026-11-04", endDate: "2026-11-05", status: "approved" },       // running today
  { id: "l3", type: "annual", startDate: "2026-11-20", endDate: "2026-11-21", status: "pending" },
  { id: "l4", type: "annual", startDate: "2026-11-22", endDate: "2026-11-23", status: "rejected" },
  { id: "l5", type: "annual", startDate: "2026-10-01", endDate: "2026-10-02", status: "approved" },     // ended
  { id: "l6", type: "annual", startDate: "2026-12-01", endDate: "2026-12-02", status: "cancelled" },
];
assert(upcomingApprovedLeave(leave, TODAY).map((l) => l.id).join(",") === "l2,l1", "approved and not ended (today included), soonest first; pending / rejected / cancelled / past never");
assert(upcomingApprovedLeave([], TODAY).length === 0, "no leave: empty");
const hol = upcomingHolidays([{ name: "Past", date: "2026-11-01" }, { name: "Today", date: "2026-11-04" }, { name: "Later", date: "2026-12-25" }, { name: "Soon", date: "2026-11-14" }], TODAY, 2);
assert(hol.map((h) => h.name).join(",") === "Today,Soon", "holidays from today on, soonest first, limited");

console.log("\n[10] removed member: only the tasks still assigned to them are in their list (the server decides; the panel adds nothing)");
const removed = groupPendingTasks([t("mine", "todo", "2026-11-03")], TZ, TODAY);
assert(removed.length === 1 && removed[0].id === "overdue" && removed[0].tasks.length === 1, "a list holding only their remaining task groups normally");
assert(groupPendingTasks([], TZ, TODAY).length === 0 && pickNextUp([], TZ, TODAY) === null, "empty list: no groups, no next up");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
