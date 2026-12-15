/**
 * Unit tests for src/lib/checkin-error.ts (pure): known business errors keep their message, unexpected errors are masked.
 * Run: .\scripts\predeploy-check.ps1 -Tests test_checkin_error_mapping.ts
 */
import { mapCheckInError, GENERIC_UNEXPECTED_ERROR } from "./src/lib/checkin-error";

let passed = 0, failed = 0;
function assert(cond: boolean, msg: string) { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.error(`  ✗ ${msg}`); } }
const err = (message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), extra);

console.log("\n[1] known business errors keep their specific message");
let r = mapCheckInError(err("Staff already has an active attendance session", { code: "ALREADY_CHECKED_IN" }));
assert(r.status === 409 && r.body.error === "Staff already has an active attendance session" && r.body.code === "ALREADY_CHECKED_IN", "ALREADY_CHECKED_IN: 409 + message + code");
r = mapCheckInError(err("Cannot check in while on break. Resume work first.", { code: "ON_BREAK" }));
assert(r.status === 409 && /on break/.test(r.body.error), "ON_BREAK: 409");
r = mapCheckInError(err("Daily attendance has already been finalized for today.", { code: "DAILY_SESSION_FINALIZED" }));
assert(r.status === 409, "DAILY_SESSION_FINALIZED: 409");
r = mapCheckInError(err("taskId must be a non-empty string", { code: "VALIDATION_ERROR", statusCode: 422 }));
assert(r.status === 422 && r.body.error === "taskId must be a non-empty string", "explicit statusCode 422 wins over the code");
r = mapCheckInError(err("This task is not assigned to you", { statusCode: 403 }));
assert(r.status === 403 && r.body.error === "This task is not assigned to you", "coordinator error with statusCode 403");
r = mapCheckInError(err("Task not found", { statusCode: 404 }));
assert(r.status === 404, "statusCode 404");
r = mapCheckInError(err("Unauthorized", { code: "UNAUTHORIZED" }));
assert(r.status === 401, "UNAUTHORIZED: 401");
r = mapCheckInError(err("Unauthorized"));
assert(r.status === 401, "plain 'Unauthorized' message: 401");
r = mapCheckInError(err("Select a task to update its status", { statusCode: 422 }));
assert(r.status === 422 && r.body.error === "Select a task to update its status", "a business message that contains words like 'select' / 'update' is NOT masked");

console.log("\n[2] unexpected errors are masked");
const prismaLike = err("\nInvalid `prisma.attendanceSession.create()` invocation:\n\nUnique constraint failed on the fields: (`firmId`,`userId`,`date`) table AttendanceSession column userId value 'u_123'", { code: "P2002" });
r = mapCheckInError(prismaLike);
assert(r.status === 500 && r.body.error === GENERIC_UNEXPECTED_ERROR, "a Prisma error (even with a code) answers 500 with the generic message");
assert(!/prisma|AttendanceSession|userId|u_123|constraint|column|table/i.test(JSON.stringify(r.body)), "the body carries no table, column, value or query text");
r = mapCheckInError(err("connect ECONNREFUSED 127.0.0.1:5432"));
assert(r.status === 500 && !/ECONNREFUSED|127\.0\.0\.1/.test(JSON.stringify(r.body)), "a driver / connection error is masked");
r = mapCheckInError(new TypeError("Cannot read properties of undefined (reading 'id')"));
assert(r.status === 500 && r.body.error === GENERIC_UNEXPECTED_ERROR, "a programming error is masked");
r = mapCheckInError(err("Something odd", { statusCode: 500 }));
assert(r.status === 500 && r.body.error === GENERIC_UNEXPECTED_ERROR, "an explicit 500 is masked too");
r = mapCheckInError(null);
assert(r.status === 500 && r.body.error === GENERIC_UNEXPECTED_ERROR, "null / undefined thrown value does not crash");
r = mapCheckInError(err("weird", { code: "SOME_UNKNOWN_CODE" }));
assert(r.status === 500 && r.body.error === GENERIC_UNEXPECTED_ERROR, "an unknown code is treated as unexpected");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
