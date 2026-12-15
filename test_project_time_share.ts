/**
 * Unit tests for src/lib/project-time-share.ts (pure). Run: .\scripts\predeploy-check.ps1 -Tests test_project_time_share.ts
 */
import { formatTimeShare } from "./src/lib/project-time-share";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

assert(formatTimeShare(3600, 7200) === "50%", "half of the total => 50%");
assert(formatTimeShare(7200, 7200) === "100%", "the whole total => 100%");
assert(formatTimeShare(0, 7200) === "—", "a person with no time => —");
assert(formatTimeShare(100, 0) === "—", "a project with no time => — (no division by zero)");
assert(formatTimeShare(0, 0) === "—", "0 of 0 => —");
assert(formatTimeShare(1, 1000) === "<1%", "a tiny non-zero share => <1%");
assert(formatTimeShare(994, 1000) === "99%" && formatTimeShare(333, 1000) === "33%" && formatTimeShare(335, 1000) === "34%", "rounds to the nearest whole percent");
assert(formatTimeShare(10, 1000) === "1%", "exactly 1% => 1%");
assert(formatTimeShare(5000, 3000) === "100%", "a share can never display above 100%");
assert(formatTimeShare(-5, 100) === "—" && formatTimeShare(5, -100) === "—", "negative input => —");
assert(formatTimeShare(NaN, 100) === "—" && formatTimeShare(5, NaN) === "—", "NaN input => —");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
