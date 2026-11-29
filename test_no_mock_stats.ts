/**
 * Source guard: surfaces that were connected to real data must not regain mock / hardcoded / fallback numbers or read from the Zustand
 * mock stores. Pure (reads source files). Run: .\scripts\predeploy-check.ps1 -Tests test_no_mock_stats.ts
 * Add a surface here in the same commit that connects it.
 */
import { readFileSync } from "fs";

let passed = 0, failed = 0;
function assert(c: boolean, m: string) { if (c) { passed++; console.log(`  ✓ ${m}`); } else { failed++; console.error(`  ✗ ${m}`); } }
const src = (p: string) => readFileSync(p, "utf8");
const FORBIDDEN: Array<[RegExp, string]> = [
  [/\|\|\s*(14|10|3|4|1)\b(?!\d)/, "numeric fallback after || (14 / 10 / 3 / 4 / 1)"],
  [/Harbour Tower|Riverside Villas/, "hardcoded filler project titles"],
  [/\b78%|Billable|\+4% vs|71%|86%/, "hardcoded utilization / billable / on-time / delta figures"],
  [/Wi-?Fi \$\{|"Wi-?Fi |Geofence \d|Site visit · /, "invented attendance method text"],
  [/baseline\s*=\s*\[/, "hardcoded chart baseline"],
  [/useProjectStore|useFirmStore|useTimeStore|useNotificationStore/, "Zustand mock store read"],
];
function guard(label: string, path: string, allow: string[] = []) {
  const text = src(path);
  for (const [re, why] of FORBIDDEN) {
    if (allow.includes(why)) continue;
    assert(!re.test(text), `${label}: no ${why}`);
  }
}

console.log("=== dashboard ===");
guard("dashboard page", "src/app/[firmSlug]/(app)/dashboard/page.tsx");
assert(/useDashboardSummary\(/.test(src("src/app/[firmSlug]/(app)/dashboard/page.tsx")), "dashboard reads GET /api/v1/dashboard/summary");
assert(!/useTasks\(|useStaff\(/.test(src("src/app/[firmSlug]/(app)/dashboard/page.tsx")), "dashboard no longer recomputes from the raw task / staff lists");

console.log("=== projects list ===");
const pl = src("src/app/[firmSlug]/(app)/projects/page.tsx");
assert(!/useProjectStore|useTasks\(|taskStatsByProject/.test(pl), "projects list: no store projects, no client-side task counting");
assert(/taskStats/.test(pl), "projects list reads the server taskStats");

console.log("=== project Overview tab ===");
const ov = src("src/components/project/OverviewTab.tsx");
assert(!/useFirmStore|useTasks\(|fetchedTasks/.test(ov), "overview: no firm store users, no firm-wide task fallback");
assert(/projectProgress\(tasks\)/.test(ov), "overview: progress uses the shared projectProgress definition");
assert(!/stageRatio|taskRatio/.test(ov), "overview: no second progress formula (stage + task average)");
assert(/m\.status \? m\.status === "active" : true/.test(ov), "overview: team workload lists ACTIVE members only");

console.log("=== staff list ===");
const sl = src("src/app/[firmSlug]/(app)/staff/page.tsx");
assert(!/openTasksCount \* 22|Math\.min\(95|workload/.test(sl), "staff list: no invented workload percentage");
assert(/s\.taskCounts/.test(sl) && !/assignedTasks\?\.length|openAndOverdue\(/.test(sl) && /getTodayInTimezone\(firmTimezone\)/.test(sl), "staff list: reads the server taskCounts (never counts the few tasks on the row) and uses the firm-timezone date");
assert(!/format\(new Date\(\), "yyyy-MM-dd"\)/.test(sl), "staff list: no browser-local 'today'");

console.log("=== staff profile ===");
const sp = src("src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx");
assert(!/Concept & Planning|Milestone Review|workloadVal|stats\.workload|pTasks\.length \|\| 1/.test(sp), "profile: no fabricated stage / task text, no invented workload, no || 1 progress");
assert(/projectProgress\(/.test(sp) && /getTodayInTimezone\(firmTimezone\)/.test(sp), "profile: shared project progress and the firm-timezone date");
assert(!/workload/.test(src("src/services/staff.service.ts")), "staff service: no workload formula");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
