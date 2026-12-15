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

console.log("=== stale-session banner: the action exists only where the server allows it ===");
assert(/declarationsAllowed = !\(firm\?\.enabledFeatures \?\? \[\]\)\.includes\("ATTENDANCE"\)/.test(MYDAY), "declarations are offered only in firms WITHOUT attendance tracking (the server refuses them otherwise)");
assert(/declarationsAllowed && stale\.map/.test(MYDAY) && /declarationsAllowed && selected && <DeclarationDialog/.test(MYDAY), "button and dialog are both gated by it");
assert(/Admin or Team Lead will resolve it/.test(MYDAY), "in an attendance firm the banner tells the person who resolves it instead");
assert(/End-time declarations are only available for firms without attendance tracking/.test(src("src/services/work-session-resolution.service.ts")), "the server rule the banner follows is still in place");

console.log("=== the dashboard wires them for Staff (and the Team Lead's own timers) ===");
assert(/\(user\.role === "staff" \|\| user\.role === "team_lead"\) && <StaleSessionBanner \/>/.test(DASH), "stale banner: Staff and Team Lead (the two roles that run their own timers), nobody else");
assert(/user\.role === "staff" && <StaffWorkQueue \/>/.test(DASH), "work queue: Staff only");
assert(/user\.role === "staff" \? \([\s\S]*<StaffHeroTimers firmSlug=\{params\.firmSlug\} \/>[\s\S]*\) : \(\s*<>[\s\S]*user\.role === "team_lead" && \([\s\S]*<StaffHeroTimers firmSlug=\{params\.firmSlug\} \/>[\s\S]*<AttendanceTimerTile/.test(DASH), "Staff get the timers; a Team Lead gets the timers AND the Quick Actions tile; Admin / Accounts keep only Quick Actions");
assert(/data-testid="staff-my-day"/.test(DASH), "the 'my day' tile is marked for the browser check");
assert(/\{user\.role !== "staff" && \(\s*<article[^>]*\s+className="t col-span-1 flex flex-col"\s+data-testid="overview-tile"/.test(DASH), "Overview (utilization / on-time) tile: every role except Staff");
assert(/\{user\.role === "staff" && \(\s*<article[^>]*data-testid="staff-overview-empty"/.test(DASH) && !/staff-overview-empty[\s\S]{0,400}utilizationPct/.test(DASH), "Staff: the Overview tile is kept but EMPTY (title only, no numbers)");
assert(/\{user\.role === "staff" && <StaffCalendar /.test(DASH), "Staff: the calendar is on the dashboard (Staff only)");

console.log("=== one timer implementation ===");
assert(/accumulatedWorkSeconds/.test(HERO), "StaffHeroTimers renders the workday timer");
assert(!existsSync("src/components/workspace/WorkdayTimerWidget.tsx") && !existsSync("src/components/workspace/ActiveTaskTimerWidget.tsx"), "the two old timer widgets are deleted");
const controlFiles = (function walk(d: string, out: string[] = []): string[] { const { readdirSync, statSync } = require("fs"); for (const f of readdirSync(d)) { const p = `${d}/${f}`; if (statSync(p).isDirectory()) walk(p, out); else if (/.tsx$/.test(p)) out.push(p); } return out; })("src").filter((f) => /\.(startBreak|endBreak|checkOut|interimDeparture|pauseTask|submitTask)\(/.test(src(f)) && /useStaffWorkspaceMutations/.test(src(f)));
assert(controlFiles.some((f) => f.endsWith("StaffHeroTimers.tsx")) && !controlFiles.some((f) => /Widget.tsx$/.test(f)), `the timer CONTROLS (break, interim departure, check-out, pause, submit) live in StaffHeroTimers, no widget copy (${controlFiles.join(", ")})`);
assert(!/useStaffWorkspaceMutations/.test(src("src/components/my-work/MyWorkPanel.tsx")), "the My Work panel has no timer controls: it only displays the same server data");
assert(!/compact/.test(HERO), "the unused compact variant is gone");
assert(existsSync("src/hooks/useStaffWorkspace.ts") && existsSync("src/services/staff-workspace.service.ts") && existsSync("src/app/api/v1/staff-workspace/route.ts"), "the staff-workspace hook, service and endpoint are untouched");
assert(!/useStaffWorkspaceMutations/.test(MYDAY) || !/accumulatedWorkSeconds/.test(MYDAY), "the new dashboard blocks do not re-implement a timer");

console.log("=== correction requests: Staff keep them, on the Attendance page ===");
const ATT = src("src/app/[firmSlug]/(app)/attendance/page.tsx");
assert(/\(isPrivileged \|\| user\?\.role === "staff"\) && user && firmId && <AttendanceCorrectionRequestPanel/.test(ATT), "Attendance page renders the own-corrections panel for Staff (and Admin / Team Lead, as before)");
assert(!/\{isPrivileged && user && firmId && <AttendanceCorrectionRequestPanel/.test(ATT), "it is no longer privileged-only");
assert(/\{isPrivileged && <AttendanceCorrectionReviewPanel/.test(ATT), "the REVIEW panel stays for Admin / Team Lead only");

console.log("=== nothing links to /workspace any more ===");
const SIDEBAR = src("src/components/layout/Sidebar.tsx");
assert(!/\/workspace/.test(SIDEBAR) && !/isWorkspaceActive/.test(SIDEBAR) && !/Team Workspace/.test(SIDEBAR), "sidebar: no Workspace (monitor) entry for any role");
assert(/title=\{userRole === "staff" \? "Tasks" : "Tasks and approvals"\}/.test(SIDEBAR), "sidebar tooltip: Staff see 'Tasks', not 'Tasks and approvals'");
assert(/id="mywork-open"|data-testid="mywork-open"/.test(SIDEBAR), "sidebar: the Staff My Work button is still there");
const TILE = src("src/components/dashboard/AttendanceTimerTile.tsx");
assert(!/\/workspace|isStaff|StaffHeroTimers/.test(TILE), "Quick Actions tile: no Staff branch and no workspace link");
function walk(dir: string, out: string[] = []): string[] {
  const { readdirSync, statSync } = require("fs");
  for (const f of readdirSync(dir)) { const p = `${dir}/${f}`; if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(p)) out.push(p); }
  return out;
}
const offenders = walk("src").filter((f) => !f.includes("(app)/workspace/") && /\/\$\{[A-Za-z.]*[sS]lug\}\/workspace|`\/\$\{firmSlug\}\/workspace|\/\$\{params\.firmSlug\}\/workspace/.test(src(f)));
assert(offenders.length === 0, `no source file builds a /workspace link (${offenders.join(", ") || "none"})`);

console.log("=== /workspace redirects everyone to the dashboard ===");
const WS = src("src/app/[firmSlug]/(app)/workspace/page.tsx");
assert(/redirect\(`\/\$\{firmSlug\}\/dashboard`\)/.test(WS), "the page redirects to /{firm}/dashboard");
assert(!/useAuthStore|user\.role|role ===|useStaffWorkspace|"use client"/.test(WS), "no role branching: the same redirect for Admin, Team Lead, Staff and Accounts, done on the server");
assert(WS.split("\n").length < 20, "the old page body is gone (redirect only)");
const checklist = src("docs/STAGING_ROLLOUT_CHECKLIST.md");
assert(!/workspace-page check-in picker/.test(checklist) && /\/workspace redirects to the dashboard/.test(checklist), "rollout checklist text updated");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
