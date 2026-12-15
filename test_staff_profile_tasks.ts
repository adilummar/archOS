/**
 * Unit tests for src/lib/staff-task-filters.ts (Staff profile Tasks tab: "All" = working list, "Done" separate). Pure, no DB.
 * Run: .\scripts\predeploy-check.ps1 -Tests test_staff_profile_tasks.ts
 */
import { matchesProfileTaskFilter, profileTaskCounts, isProfileTaskOverdue } from "./src/lib/staff-task-filters";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const NOW = new Date("2026-11-25T12:00:00Z");
const PAST = "2026-11-20T00:00:00.000Z";
const FUTURE = "2026-12-20T00:00:00.000Z";
const t = (status: string, dueDate?: string | null) => ({ status, dueDate: dueDate ?? null });

console.log("=== All = working list, Done separate ===");
const statuses = ["todo", "assigned", "active", "in_progress", "revision_requested", "blocked", "on_hold"];
for (const s of statuses) assert(matchesProfileTaskFilter(t(s), "all", NOW) && !matchesProfileTaskFilter(t(s), "done", NOW), `${s}: in All, not in Done`);
for (const s of ["completed", "done", "approved"]) assert(!matchesProfileTaskFilter(t(s), "all", NOW) && matchesProfileTaskFilter(t(s), "done", NOW), `${s}: in Done, NOT in All`);

console.log("=== cancelled (and unknown) statuses stay out of All and Done ===");
assert(!matchesProfileTaskFilter(t("cancelled"), "all", NOW), "cancelled: not in All");
assert(!matchesProfileTaskFilter(t("cancelled"), "done", NOW), "cancelled: not in Done");
assert(!matchesProfileTaskFilter(t("cancelled", PAST), "overdue", NOW), "cancelled with a past due date: not overdue");
assert(!matchesProfileTaskFilter(t("cancelled"), "in_progress", NOW), "cancelled: not in progress");

console.log("=== one definition: a flagged-blocked task is Blocked, not In progress (task-overview.ts) ===");
assert(!matchesProfileTaskFilter({ ...t("in_progress"), isBlocked: true }, "in_progress", NOW), "in_progress + isBlocked flag: not In progress");
assert(!matchesProfileTaskFilter(t("blocked"), "in_progress", NOW), "status blocked: not In progress");
assert(matchesProfileTaskFilter({ ...t("in_progress"), isBlocked: false }, "in_progress", NOW), "unflagged in_progress: In progress");

console.log("=== in progress / overdue ===");
assert(matchesProfileTaskFilter(t("in_progress"), "in_progress", NOW) && !matchesProfileTaskFilter(t("todo"), "in_progress", NOW), "in progress filter = in_progress only");
assert(isProfileTaskOverdue(t("todo", PAST), NOW) === true, "working task past due is overdue");
assert(isProfileTaskOverdue(t("todo", FUTURE), NOW) === false, "future due is not overdue");
assert(isProfileTaskOverdue(t("todo"), NOW) === false, "no due date is not overdue");
assert(isProfileTaskOverdue(t("completed", PAST), NOW) === false && isProfileTaskOverdue(t("approved", PAST), NOW) === false, "finished tasks are never overdue");
assert(isProfileTaskOverdue(t("todo", "not-a-date"), NOW) === false, "invalid due date is not overdue");
assert(isProfileTaskOverdue({ status: "todo", dueDate: new Date("2026-11-24T00:00:00Z") }, NOW) === true, "accepts Date objects");

console.log("=== In review: its own pill, not in All (owner 2026-12-13) ===");
for (const s of ["submitted_for_review", "review"]) {
  assert(!matchesProfileTaskFilter(t(s), "all", NOW) && matchesProfileTaskFilter(t(s), "in_review", NOW) && !matchesProfileTaskFilter(t(s), "done", NOW), `${s}: In review only`);
  assert(!matchesProfileTaskFilter(t(s, PAST), "overdue", NOW), `${s} past its due date: not overdue (waiting on the reviewer)`);
}
assert(matchesProfileTaskFilter(t("revision_requested"), "all", NOW) && !matchesProfileTaskFilter(t("revision_requested"), "in_review", NOW), "returned for changes: back in All");

console.log("=== counts add up ===");
const mixed = [t("todo"), t("in_progress", PAST), t("review"), t("blocked", FUTURE), t("completed"), t("done"), t("approved"), t("cancelled", PAST)];
const c = profileTaskCounts(mixed, NOW);
assert(c.all === 3, `All = 3 working tasks (got ${c.all})`);
assert(c.in_review === 1, `In review = 1 (got ${c.in_review})`);
assert(c.done === 3, `Done = 3 finished tasks (got ${c.done})`);
assert(c.in_progress === 1, `In progress = 1 (got ${c.in_progress})`);
assert(c.overdue === 1, `Overdue = 1 (got ${c.overdue})`);
assert(c.all + c.in_review + c.done + 1 === mixed.length, "All + In review + Done + the cancelled one = every task (no overlap, nothing lost)");
const empty = profileTaskCounts([], NOW);
assert(empty.all === 0 && empty.done === 0 && empty.in_progress === 0 && empty.overdue === 0, "no tasks: all counts are 0");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
