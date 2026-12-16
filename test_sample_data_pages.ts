/**
 * Class C surfaces (no database model yet): the sample-data banner rule, the notification bell, the retired Time Tracker and the old /super page.
 * Pure (logic + source). Run: .\scripts\predeploy-check.ps1 -Tests test_sample_data_pages.ts
 */
import { readFileSync } from "fs";
import { isSampleDataPage, lastSegment, SAMPLE_DATA_SEGMENTS } from "./src/lib/sample-data-pages";

let passed = 0, failed = 0;
function assert(c: boolean, m: string) { if (c) { passed++; console.log(`  ✓ ${m}`); } else { failed++; console.error(`  ✗ ${m}`); } }
const src = (p: string) => readFileSync(p, "utf8");

console.log("=== which pages carry the Sample data banner ===");
assert(SAMPLE_DATA_SEGMENTS.join() === "rfi,change-requests", "the two mock modules (variation orders are real since step 6)");
for (const seg of SAMPLE_DATA_SEGMENTS) assert(isSampleDataPage(`/cr-demo/${seg}`) && isSampleDataPage(`/cr-demo/${seg}/`) && isSampleDataPage(`/cr-demo/${seg}?x=1`), `/${seg}: banner (also with a trailing slash or query)`);
for (const ok of ["dashboard", "tasks", "projects", "staff", "attendance", "meetings", "site-reports", "settings", "workspace"]) assert(!isSampleDataPage(`/cr-demo/${ok}`), `/${ok}: real data, no banner`);
assert(!isSampleDataPage("/cr-demo/projects/finance-tower") && !isSampleDataPage("/finance-firm/dashboard"), "only the LAST path segment counts (a project or firm named finance is not a mock page)");
assert(lastSegment("/a/b/") === "b" && lastSegment("") === "", "lastSegment edge cases");

console.log("=== wiring ===");
assert(/isSampleDataPage\(pathname\) && <SampleDataBanner/.test(src("src/app/[firmSlug]/(app)/AppShell.tsx")), "the app layout renders the banner on those pages");
assert(/role="note"/.test(src("src/components/shared/SampleDataBanner.tsx")) && !/onClick|onDismiss|setState|useState/.test(src("src/components/shared/SampleDataBanner.tsx")), "the banner is permanent (no dismiss control)");
const top = src("src/components/layout/Topbar.tsx");
assert(!/useNotificationStore|unreadCount/.test(top), "bell: no mock-store count or unread dot");
assert(/not available yet/.test(top), "bell: says notifications are not available yet");
const sb = src("src/components/layout/Sidebar.tsx");
assert(!/id: "time"|Time Tracker/.test(sb), "sidebar: Time Tracker is gone");
assert(/redirect\(`\/\$\{firmSlug\}\/attendance`\)/.test(src("src/app/[firmSlug]/(app)/time/page.tsx")) && !/useTimeStore/.test(src("src/app/[firmSlug]/(app)/time/page.tsx")), "/time redirects to Attendance and no longer reads the mock time store");
assert(/redirect\("\/super-admin"\)/.test(src("src/app/(super-admin)/super/page.tsx")) && !/useFirmStore|useProjectStore/.test(src("src/app/(super-admin)/super/page.tsx")), "/super redirects to /super-admin and no longer shows store numbers");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
