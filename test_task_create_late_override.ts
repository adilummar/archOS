/**
 * A task with a late due date and its override reason are saved in ONE request and ONE transaction (staging bug 2026-12-15:
 * an Admin saw "Internal Server Error" after the task had saved, because the second, override request refused non-Team-Leads
 * with a plain Error). Pure (reads source). Run: .\scripts\predeploy-check.ps1 -Tests test_task_create_late_override.ts
 */
import { readFileSync } from "fs";

let passed = 0, failed = 0;
function assert(c: boolean, m: string) { if (c) { passed++; console.log(`  ✓ ${m}`); } else { failed++; console.error(`  ✗ ${m}`); } }

const SVC = readFileSync("src/services/task.service.ts", "utf8");
const DRAWER = readFileSync("src/components/drawers/NewTaskDrawer.tsx", "utf8");
const create = SVC.slice(SVC.indexOf("export async function createTask"), SVC.indexOf("export async function updateTask"));
const override = SVC.slice(SVC.indexOf("export async function assignTaskWithOverride"), SVC.indexOf("export async function getTaskById"));

console.log("=== createTask ===");
assert(/TASK_CREATE_FIELDS/.test(create) && !/tx\.task\.create\(\{\s*data:\s*body/.test(create), "only listed fields reach tx.task.create (no request body as it came)");
assert(!/"status"|"approvalStatus"|"isArchived"|"firmId"/.test(SVC.slice(SVC.indexOf("TASK_CREATE_FIELDS"), SVC.indexOf("TASK_CREATE_FIELDS") + 300)), "status, approval, archive and firmId are not creatable fields");
assert(/data\.assignerId = ctx\.userId/.test(create), "the creator is always the signed-in user");
assert(/lateOverride/.test(create) && /tx\.taskAssignmentOverride\.create/.test(create), "the late-assignment reason is recorded inside createTask's transaction");
assert(/canOverrideLeadTime\(ctx/.test(create), "createTask checks who may approve a late assignment");

console.log("=== assignTaskWithOverride ===");
assert(/canOverrideLeadTime\(ctx/.test(override) && /forbidden\(/.test(override), "Admin or the project's Team Lead; others get a safe 403, not a 500");
assert(/data\.firmId = ctx\.firmId/.test(override), "the firm comes from the session, not the request body");
assert(/firmId: ctx\.firmId \}, include/.test(override), "the task is looked up in the signed-in firm only");

console.log("=== New Task drawer ===");
assert(/lateOverride: \{ reason: overrideReason\.trim\(\) \}/.test(DRAWER), "the Override button sends the reason with the task");
assert(!/overrideTaskMut/.test(DRAWER), "no second request after the task is created");
assert(/already passed/.test(DRAWER), "a past due date is described as passed, not as a lead-time problem");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
