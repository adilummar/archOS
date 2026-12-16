/**
 * Pure tests for src/lib/me-tabs.ts: old /my-desk links land on the matching tab of the "Me" page.
 * Run: npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node"}' test_me_tabs.ts
 */
import { meHrefFromMyDesk, ME_TAB_IDS } from "./src/lib/me-tabs";

let pass = 0, fail = 0;
const check = (ok: boolean, label: string) => { if (ok) { pass++; console.log("  ok  " + label); } else { fail++; console.log("  FAIL " + label); } };
const eq = (got: string, want: string, label: string) => check(got === want, `${label} (got ${got})`);

eq(meHrefFromMyDesk("acme", ""), "/acme/me", "no tab → Today");
eq(meHrefFromMyDesk("acme", "tab=overview"), "/acme/me", "overview → Today (no tab param)");
eq(meHrefFromMyDesk("acme", "tab=tasks"), "/acme/me?tab=work", "tasks → My Work");
eq(meHrefFromMyDesk("acme", "tab=projects"), "/acme/me?tab=projects", "projects kept");
eq(meHrefFromMyDesk("acme", "tab=team"), "/acme/me?tab=team", "team kept");
eq(meHrefFromMyDesk("acme", "tab=schedule"), "/acme/me?tab=schedule", "schedule kept");
eq(meHrefFromMyDesk("acme", "tab=nonsense"), "/acme/me", "unknown tab → Today");
eq(meHrefFromMyDesk("acme", "tab=tasks&x=1"), "/acme/me?x=1&tab=work", "other params kept");
eq(meHrefFromMyDesk("acme", "?tab=team"), "/acme/me?tab=team", "leading ? accepted");
check(ME_TAB_IDS.join() === "today,work,attendance,leave,projects,team,schedule", "tab ids");
eq(meHrefFromMyDesk("acme", "tab=attendance"), "/acme/me", "a Me-only tab name is not an old My Desk tab");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
