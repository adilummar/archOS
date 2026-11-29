/**
 * The Team Workspace page is removed and everything Staff did there lives elsewhere. Pure (reads source). Sections are added with the
 * commit that makes them true. Run: .\scripts\predeploy-check.ps1 -Tests test_workspace_removal.ts
 */
import { readFileSync, existsSync } from "fs";

let passed = 0, failed = 0;
function assert(c: boolean, m: string) { if (c) { passed++; console.log(`  ✓ ${m}`); } else { failed++; console.error(`  ✗ ${m}`); } }
const src = (p: string) => readFileSync(p, "utf8");

const HERO = src("src/components/dashboard/StaffHeroTimers.tsx");
const MYDAY = src("src/components/dashboard/StaffMyDay.tsx");
const DASH = src("src/app/[firmSlug]/(app)/dashboard/page.tsx");

console.log("=== every action from the old page is on the Staff dashboard ===");
const parity: Array<[string, RegExp, string]> = [
  ["check-in with a task picker", /<CheckInControl[^>]*buttonStyle/, HERO],
  ["late status next to the workday timer", /describeLate\(workday\.late\)/, HERO],
  ["take a break", /m\.startBreak\(sessionId\)/, HERO],
  ["end a break", /m\.endBreak\(sessionId\)/, HERO],
  ["break elapsed", /activeBreak\.elapsedSeconds/, HERO],
  ["interim departure", /m\.interimDeparture\(\{ sessionId \}\)/, HERO],
  ["return from interim departure (check in again)", /Check In \(return\)/, HERO],
  ["check out", /m\.checkOut\(sessionId\)/, HERO],
  ["start a task when none is running", /aria-label="Choose a task to start"/, HERO],
  ["switch to another task while one runs", /aria-label="Switch to another task"[\s\S]*m\.startTask\(switchTo\)/, HERO],
  ["pause the task timer", /m\.pauseTask\(active\.taskId\)/, HERO],
  ["submit the running task for review", /m\.submitTask\(active\.taskId\)/, HERO],
  ["pause a client-revision timer", /m\.pauseRevision\(active\.clientRevisionId!\)/, HERO],
  ["stale session banner with Declare End Time", /Declare End Time[\s\S]*DeclarationDialog|DeclarationDialog[\s\S]*Declare End Time/, MYDAY],
  ["assigned-task queue + client revisions (StaffTaskQueue)", /<StaffTaskQueue[\s\S]*clientRevisions=\{data\.clientRevisions\}/, MYDAY],
];
for (const [name, re, text] of parity) assert(re.test(text), `dashboard: ${name}`);
assert(!/firmSlug\}\/workspace/.test(HERO), "the timers no longer link to /workspace");

console.log("=== the dashboard wires them for Staff only ===");
assert(/user\.role === "staff" && <StaleSessionBanner \/>/.test(DASH), "stale banner: Staff only");
assert(/user\.role === "staff" && <StaffWorkQueue \/>/.test(DASH), "work queue: Staff only");
assert(/user\.role === "staff" \? \([\s\S]*<StaffHeroTimers firmSlug=\{params\.firmSlug\} \/>[\s\S]*\) : \(\s*<AttendanceTimerTile/.test(DASH), "Staff get the timers, everyone else keeps the Quick Actions tile");
assert(/data-testid="staff-my-day"/.test(DASH), "the 'my day' tile is marked for the browser check");

console.log("=== one timer implementation ===");
const uses = ["src/components/dashboard/StaffHeroTimers.tsx", "src/components/workspace/WorkdayTimerWidget.tsx"].filter((f) => existsSync(f) && /accumulatedWorkSeconds/.test(src(f)));
assert(uses.includes("src/components/dashboard/StaffHeroTimers.tsx"), "StaffHeroTimers renders the workday timer");
assert(!/useStaffWorkspaceMutations/.test(MYDAY) || !/accumulatedWorkSeconds/.test(MYDAY), "the new dashboard blocks do not re-implement a timer");

console.log("=== correction requests: Staff keep them, on the Attendance page ===");
const ATT = src("src/app/[firmSlug]/(app)/attendance/page.tsx");
assert(/\(isPrivileged \|\| user\?\.role === "staff"\) && user && firmId && <AttendanceCorrectionRequestPanel/.test(ATT), "Attendance page renders the own-corrections panel for Staff (and Admin / Team Lead, as before)");
assert(!/\{isPrivileged && user && firmId && <AttendanceCorrectionRequestPanel/.test(ATT), "it is no longer privileged-only");
assert(/\{isPrivileged && <AttendanceCorrectionReviewPanel/.test(ATT), "the REVIEW panel stays for Admin / Team Lead only");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
