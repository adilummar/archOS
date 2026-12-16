// A task edit may carry only the fields its role may change; nothing else reaches the database.
import { pickTaskEdit } from "./src/lib/task-update-fields";
let failed = 0;
const check = (ok: boolean, label: string) => { if (!ok) failed++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`); };
const throws = (fn: () => unknown, status: number, label: string) => { try { fn(); check(false, `${label} (nothing thrown)`); } catch (e) { check((e as { statusCode?: number }).statusCode === status, label); } };

const ok = pickTaskEdit("admin", { title: " New ", priority: "high", dueDate: "2026-12-20", tags: ["a"] });
check(ok.title === "New" && ok.priority === "high" && ok.dueDate === "2026-12-20", "an Admin's ordinary edit passes, cleaned");
for (const key of ["id", "firmId", "projectId", "assignerId", "approvalStatus", "approvedById", "completedAt", "startedAt", "isArchived", "revisionCount", "createdAt", "isAtRisk", "subtasks", "project", "workSessions"]) {
  throws(() => pickTaskEdit("admin", { title: "x", [key]: "evil" }), 422, `Admin cannot set "${key}"`);
}
throws(() => pickTaskEdit("admin", { title: { set: "x" } }), 422, "a database operation in the title is refused");
throws(() => pickTaskEdit("admin", { dueDate: "not a date" }), 422, "a bad date is refused");
throws(() => pickTaskEdit("admin", { tags: [1, 2] }), 422, "tags must be text");
throws(() => pickTaskEdit("admin", null), 422, "a missing body is refused");
throws(() => pickTaskEdit("admin", []), 422, "a list body is refused");
throws(() => pickTaskEdit("team_lead", { isBlocked: true }), 403, "a Team Lead cannot block a task");
throws(() => pickTaskEdit("staff", { assigneeId: "someone" }), 403, "Staff cannot reassign");
throws(() => pickTaskEdit("staff", { status: "completed" }), 403, "Staff cannot set a status here");
check(Object.keys(pickTaskEdit("staff", { title: "mine", tags: [] })).join() === "title,tags", "Staff can edit title, description and tags");
check(Object.keys(pickTaskEdit("accounts", {})).length === 0, "an unknown role with no fields changes nothing");
throws(() => pickTaskEdit("accounts", { title: "x" }), 403, "Accounts cannot edit tasks");
// TASK-02: priority and status take known values only.
throws(() => pickTaskEdit("admin", { status: "complete" }), 422, "a status typo is refused");
throws(() => pickTaskEdit("admin", { priority: "hihg" }), 422, "a priority typo is refused");
check(pickTaskEdit("admin", { status: "completed" }).status === "completed", "a real status is accepted");
check(pickTaskEdit("team_lead", { priority: "urgent" }).priority === "high" && pickTaskEdit("admin", { priority: "Medium" }).priority === "normal", "old priority names are stored on the one scale");
console.log(`\n=== test_task_update_fields: ${failed ? failed + " failed" : "all passed"} ===`);
process.exit(failed ? 1 : 0);
