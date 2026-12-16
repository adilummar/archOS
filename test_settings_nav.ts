/**
 * Settings sidebar structure and role filter (pure). Run: .\scripts\predeploy-check.ps1 -Tests test_settings_nav.ts
 */
import { SETTINGS_NAV_GROUPS, getVisibleSettingsNav, normalizeSettingsSection, resolveActiveSection, TEAM_LEAD_SECTIONS } from "./src/lib/settings-nav";
import { canManageTemplates } from "./src/lib/template-permissions";

let passed = 0, failed = 0;
function assert(c: boolean, m: string) { if (c) { passed++; console.log(`  ✓ ${m}`); } else { failed++; console.error(`  ✗ ${m}`); } }
const ids = (gs: ReturnType<typeof getVisibleSettingsNav>) => gs.flatMap((g) => g.items.map((i) => i.id));

console.log("=== admin: all 11 items in 5 groups, stated order ===");
const admin = getVisibleSettingsNav("admin");
assert(admin.length === 5, "5 groups");
assert(admin.map((g) => g.label).join("|") === "Workspace|People & Operations|Workflow & Documents|Finance & Accounts|Preferences", "group order and headings");
assert(ids(admin).join() === "general-profile,company-details,project-categories,project-config,staff-roles,attendance-hours,working-days-holidays,leave-policies,project-templates,finance-defaults,notifications", "11 items, stated order and ids");
assert(admin.map((g) => g.items.length).join() === "4,4,1,1,1", "items per group 4,4,1,1,1");
assert(admin.map((g) => g.items.map((i) => i.label).join("/")).join("|") === "General Profile/Company Details/Project Categories/Project Configuration|Team & Roles/Attendance & Hours/Working Days & Holidays/Leave & Policies|Templates & Workflows|Finance & Billing|Notifications", "item labels");
assert(new Set(ids(admin)).size === 11, "every id appears exactly once");

console.log("=== team lead: 2 items in 2 groups, empty groups hidden ===");
const tl = getVisibleSettingsNav("team_lead");
assert(tl.length === 2 && ids(tl).join() === "project-templates,notifications", "templates + notifications only");
assert(tl.map((g) => g.label).join("|") === "Workflow & Documents|Preferences", "only Workflow & Documents and Preferences render");
assert(tl.every((g) => g.items.length > 0), "no empty group");
assert(TEAM_LEAD_SECTIONS.join() === "project-templates,notifications", "TEAM_LEAD_SECTIONS unchanged from today");

console.log("=== other roles: nothing (access unchanged, no widening) ===");
for (const r of ["staff", "accounts", "super_admin", "client", "", undefined, null]) assert(getVisibleSettingsNav(r as any).length === 0, `role ${JSON.stringify(r)}: no nav`);
assert(SETTINGS_NAV_GROUPS.flatMap((g) => g.items).length === 11, "source constant is not mutated by filtering");

console.log("=== legacy ?section= values ===");
assert(normalizeSettingsSection("firm-profile") === "general-profile", "firm-profile -> general-profile");
assert(normalizeSettingsSection("portal-settings") === "project-config", "portal-settings -> project-config");
assert(normalizeSettingsSection("leave-settings") === "leave-policies", "leave-settings -> leave-policies");
assert(normalizeSettingsSection(null) === null && normalizeSettingsSection("notifications") === "notifications", "null stays null, current ids pass through");
assert(resolveActiveSection("firm-profile", "admin") === "general-profile", "admin: firm-profile resolves");
assert(resolveActiveSection("portal-settings", "admin") === "project-config", "admin: portal-settings resolves");
assert(resolveActiveSection("leave-settings", "admin") === "leave-policies", "admin: leave-settings resolves");
for (const id of ids(admin)) assert(resolveActiveSection(id, "admin") === id, `admin: ${id} opens itself`);

console.log("=== team lead: targets they cannot see land on their default, never access denied ===");
for (const raw of ["portal-settings", "firm-profile", "leave-settings", "staff-roles", "finance-defaults", "company-details", "bogus", null]) {
  assert(resolveActiveSection(raw as any, "team_lead") === "project-templates", `team lead ?section=${raw}: project-templates`);
}
assert(resolveActiveSection("notifications", "team_lead") === "notifications", "team lead: notifications opens");
assert(resolveActiveSection("project-templates", "team_lead") === "project-templates", "team lead: templates opens");
assert(resolveActiveSection("bogus", "admin") === "general-profile" && resolveActiveSection(null, "admin") === "general-profile", "admin: unknown or missing -> general-profile");

// ROLE-01: one rule for the screen and the server: Admin and super_admin manage templates, nobody else.
for (const r of ["admin", "super_admin"]) assert(canManageTemplates(r), `${r} manages templates`);
for (const r of ["team_lead", "staff", "accounts", undefined, null, ""]) assert(!canManageTemplates(r as any), `${String(r)} sees templates read-only`);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
