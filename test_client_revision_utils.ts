import {
  CLIENT_REVISION_STATUSES, CLIENT_REVISION_OPEN_STATUSES, CLIENT_REVISION_TERMINAL_STATUSES,
  actionOwnerForStatus, canTransition, statusAfter, checkTaskEligibleForClientRevision,
  computeRevisionCapabilities, getClientRevisionActionState, formatClientRevisionChip, splitWorkTime, isRevisionManager,
  ALLOWED_FROM, type ClientRevisionAction,
} from "./src/lib/client-revision-utils";
import { computeTasksOverview } from "./src/lib/task-overview";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log("=== CLIENT REVISION: statuses / action owner ===");
const expectOwner: Record<string, string> = {
  requested: "assigner", assigned: "staff", in_progress: "staff", rework_required: "staff",
  submitted: "reviewer", reviewing: "reviewer", approved: "none", closed: "none", cancelled: "none",
};
for (const s of CLIENT_REVISION_STATUSES) assert(actionOwnerForStatus(s) === expectOwner[s], `owner(${s}) = ${expectOwner[s]}`);
assert(CLIENT_REVISION_OPEN_STATUSES.length + CLIENT_REVISION_TERMINAL_STATUSES.length === CLIENT_REVISION_STATUSES.length, "open + terminal partition all statuses");
assert(getClientRevisionActionState("submitted").ownerLabel.includes("Team Lead"), "submitted label names the Team Lead");
assert(formatClientRevisionChip(2) === "CR2" && formatClientRevisionChip(0) === null, "chip is CR# (never R#)");

console.log("=== transitions ===");
assert(statusAfter("requested", "assign") === "assigned", "assign requested → assigned");
assert(statusAfter("in_progress", "assign") === "in_progress", "reassign keeps status");
assert(statusAfter("rework_required", "assign") === "rework_required", "reassign keeps rework_required");
assert(statusAfter("rework_required", "start") === "in_progress", "resume after corrections → in_progress (same cycle)");
assert(statusAfter("reviewing", "return") === "rework_required", "return → rework_required");
assert(statusAfter("submitted", "approve") === "closed", "approve closes in one step");
assert(canTransition("requested", "start") === false, "cannot start before assignment");
assert(canTransition("closed", "approve") === false && canTransition("closed", "cancel") === false, "terminal statuses accept nothing");
assert(canTransition("in_progress", "approve") === false, "cannot approve unsubmitted work");
assert(canTransition("submitted", "submit") === false, "cannot submit twice");
for (const a of Object.keys(ALLOWED_FROM) as ClientRevisionAction[]) {
  for (const from of ALLOWED_FROM[a]) {
    const next = statusAfter(from, a);
    assert(CLIENT_REVISION_STATUSES.includes(next), `${from} --${a}--> ${next} is a valid status`);
  }
}

console.log("=== eligibility (test 1/2) ===");
assert(checkTaskEligibleForClientRevision({ status: "completed", isArchived: false, projectStatus: "active" }).ok, "completed task is eligible");
assert(!checkTaskEligibleForClientRevision({ status: "completed", isArchived: false, projectStatus: "completed" }).ok, "completed project rejected (read-only until it is reopened)");
for (const st of ["future", "active", "todo", "assigned", "in_progress", "review", "submitted_for_review", "revision_requested", "cancelled", "approved", "done", "blocked"]) {
  assert(!checkTaskEligibleForClientRevision({ status: st, isArchived: false, projectStatus: "active" }).ok, `status ${st} is NOT eligible`);
}
assert(!checkTaskEligibleForClientRevision({ status: "completed", isArchived: true, projectStatus: "active" }).ok, "archived completed task rejected");
assert(!checkTaskEligibleForClientRevision({ status: "completed", isArchived: false, projectStatus: "cancelled" }).ok, "cancelled project rejected");

console.log("=== capabilities / authorization (test 16) ===");
const base = { status: "requested", assigneeId: null as string | null, projectTeamLeadId: "tl1", assigneeHasOpenSession: false };
assert(isRevisionManager({ userId: "a", role: "admin" }, "tl1"), "admin manages");
assert(isRevisionManager({ userId: "tl1", role: "team_lead" }, "tl1"), "project TL manages");
assert(!isRevisionManager({ userId: "tl2", role: "team_lead" }, "tl1"), "other TL does NOT manage");
assert(!isRevisionManager({ userId: "s1", role: "staff" }, "tl1"), "staff does NOT manage");
assert(!isRevisionManager({ userId: "ac", role: "accounts" }, "tl1"), "accounts does NOT manage");
assert(computeRevisionCapabilities({ userId: "s1", role: "staff" }, base).canAssign === false, "staff cannot assign");
assert(computeRevisionCapabilities({ userId: "tl1", role: "team_lead" }, base).canAssign === true, "project TL can assign requested");
const assigned = { ...base, status: "assigned", assigneeId: "s1" };
assert(computeRevisionCapabilities({ userId: "s1", role: "staff" }, assigned).canStart === true, "assignee can start");
assert(computeRevisionCapabilities({ userId: "s2", role: "staff" }, assigned).canStart === false, "other staff cannot start");
assert(computeRevisionCapabilities({ userId: "a", role: "admin" }, assigned).canStart === false, "admin cannot start on behalf (assignee only)");
const working = { ...base, status: "in_progress", assigneeId: "s1", assigneeHasOpenSession: true };
assert(computeRevisionCapabilities({ userId: "s1", role: "staff" }, working).canSubmit === true, "assignee can submit with an open session");
assert(computeRevisionCapabilities({ userId: "s1", role: "staff" }, working).canStart === false, "no double start while a session is open");
assert(computeRevisionCapabilities({ userId: "s1", role: "staff" }, { ...working, assigneeHasOpenSession: false }).canStart === true, "in_progress without session can resume");
const submitted = { ...base, status: "submitted", assigneeId: "s1" };
assert(computeRevisionCapabilities({ userId: "tl1", role: "team_lead" }, submitted).canReview === true, "project TL can review");
assert(computeRevisionCapabilities({ userId: "tl2", role: "team_lead" }, submitted).canReview === false, "other TL cannot review");
assert(computeRevisionCapabilities({ userId: "s1", role: "staff" }, submitted).canReview === false, "assignee cannot review own work");

console.log("=== work time split (tests 13/14) ===");
const t0 = new Date("2026-11-10T09:00:00Z");
const at = (m: number) => new Date(t0.getTime() + m * 60000);
const split = splitWorkTime([
  { clientRevisionId: null, startedAt: at(0), endedAt: at(60), durationSeconds: 3600 },
  { clientRevisionId: null, startedAt: at(100), endedAt: at(130), durationSeconds: 1800 },
  { clientRevisionId: "R1", startedAt: at(1000), endedAt: at(1030), durationSeconds: 1800 },
  { clientRevisionId: "R1", startedAt: at(1100), endedAt: at(1115), durationSeconds: 900 },
  { clientRevisionId: "R2", startedAt: at(2000), endedAt: null, durationSeconds: null },
], at(2010));
assert(split.originalSeconds === 5400 && split.originalSessionCount === 2, "original time = 90m over 2 sessions, excludes revisions");
assert(split.byRevision["R1"].seconds === 2700 && split.byRevision["R1"].sessionCount === 2, "R1 = sum of its 2 sessions (45m)");
assert(split.byRevision["R2"].seconds === 600 && split.byRevision["R2"].hasOpenSession, "R2 open session counted to server now");
assert(split.revisionSeconds === 3300 && split.revisionSessionCount === 3, "revision total separate from original");

console.log("=== overview counts unaffected by an open revision (test 17) ===");
const m = computeTasksOverview([{ status: "completed" }, { status: "completed", hasOpenClientRevision: true }, { status: "todo" }], "Asia/Kolkata", "2026-11-13");
assert(m.completed === 2 && m.total === 3, "completed task under revision still counts as completed");
assert(m.underClientRevision === 1, "overlay counts the task separately (not added to total)");
const m2 = computeTasksOverview([{ status: "todo", hasOpenClientRevision: true }], "Asia/Kolkata", "2026-11-13");
assert(m2.underClientRevision === 0 && m2.completed === 0, "overlay only applies to completed tasks");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
