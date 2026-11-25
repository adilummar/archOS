/**
 * Unit tests for src/lib/project-links.ts (pure). Run: .\scripts\predeploy-check.ps1 -Tests test_project_links.ts
 */
import { projectTasksHref } from "./src/lib/project-links";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

const ID = "3408ca35-5e99-4f0d-afb0-e9b727edf106";
assert(projectTasksHref("cr-demo", ID) === `/cr-demo/projects/${ID}?tab=tasks`, "builds /{firm}/projects/{id}?tab=tasks (same shape as the Tasks page links)");
assert(projectTasksHref("cr-demo", ID)!.endsWith("?tab=tasks"), "always lands on the Task tab");
assert(projectTasksHref("", ID) === null && projectTasksHref(undefined, ID) === null && projectTasksHref(null, ID) === null, "no firm slug => null (render plain text)");
assert(projectTasksHref("cr-demo", "") === null && projectTasksHref("cr-demo", undefined) === null && projectTasksHref("cr-demo", null) === null, "no project id => null");
assert(projectTasksHref("  cr-demo ", ` ${ID} `) === `/cr-demo/projects/${ID}?tab=tasks`, "trims whitespace");
assert(projectTasksHref("a/b", "x?y") === "/a%2Fb/projects/x%3Fy?tab=tasks", "path-significant characters are encoded, so an id can never change the route or add a query");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
