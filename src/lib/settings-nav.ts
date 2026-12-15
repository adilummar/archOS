/**
 * Settings sidebar structure and its role filter (pure: no React, unit-tested by test_settings_nav.ts).
 * The page renders ONLY what getVisibleSettingsNav() returns, so the layout and the permissions cannot drift apart.
 * Navigation only: it does not grant access to anything; each section component still enforces its own role check.
 */
export type SettingsSection =
  | "general-profile"
  | "company-details"
  | "attendance-hours"
  | "working-days-holidays"
  | "project-templates"
  | "project-categories"
  | "staff-roles"
  | "leave-policies"
  | "project-config"
  | "finance-defaults"
  | "notifications"
  // legacy ids (old ?section= links), normalised by normalizeSettingsSection
  | "firm-profile"
  | "portal-settings"
  | "leave-settings";

export type SettingsGroupIcon = "workspace" | "people" | "workflow" | "finance" | "preferences";

export interface SettingsNavItem {
  id: SettingsSection;
  label: string;
}

export interface SettingsNavGroup {
  id: string;
  label: string;
  icon: SettingsGroupIcon;
  items: SettingsNavItem[];
}

export const SETTINGS_NAV_GROUPS: SettingsNavGroup[] = [
  {
    id: "workspace", label: "Workspace", icon: "workspace",
    items: [
      { id: "general-profile", label: "General Profile" },
      { id: "company-details", label: "Company Details" },
      { id: "project-categories", label: "Project Categories" },
      { id: "project-config", label: "Project Configuration" },
    ],
  },
  {
    id: "people-operations", label: "People & Operations", icon: "people",
    items: [
      { id: "staff-roles", label: "Team & Roles" },
      { id: "attendance-hours", label: "Attendance & Hours" },
      { id: "working-days-holidays", label: "Working Days & Holidays" },
      { id: "leave-policies", label: "Leave & Policies" },
    ],
  },
  {
    id: "workflow-documents", label: "Workflow & Documents", icon: "workflow",
    items: [{ id: "project-templates", label: "Templates & Workflows" }],
  },
  {
    id: "finance-accounts", label: "Finance & Accounts", icon: "finance",
    items: [{ id: "finance-defaults", label: "Finance & Billing" }],
  },
  {
    id: "preferences", label: "Preferences", icon: "preferences",
    items: [{ id: "notifications", label: "Notifications" }],
  },
];

/** What a Team Lead sees today (unchanged). */
export const TEAM_LEAD_SECTIONS: SettingsSection[] = ["project-templates", "notifications"];

/** Admin: everything. Team Lead: TEAM_LEAD_SECTIONS. Any other role: nothing. Groups without visible items are dropped. */
export function getVisibleSettingsNav(role: string | undefined | null): SettingsNavGroup[] {
  if (role !== "admin" && role !== "team_lead") return [];
  const allowed = (id: SettingsSection) => role === "admin" || TEAM_LEAD_SECTIONS.includes(id);
  return SETTINGS_NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.id)) }))
    .filter((g) => g.items.length > 0);
}

export function normalizeSettingsSection(raw: string | null | undefined): SettingsSection | null {
  if (raw === "firm-profile") return "general-profile";
  if (raw === "portal-settings") return "project-config";
  if (raw === "leave-settings") return "leave-policies";
  return (raw as SettingsSection | null | undefined) ?? null;
}

export function defaultSettingsSection(role: string | undefined | null): SettingsSection {
  return role === "team_lead" ? "project-templates" : "general-profile";
}

/** The section to show: the (normalised) requested one if the role can see it, otherwise the role's default. Never an access-denied page for a Team Lead. */
export function resolveActiveSection(raw: string | null | undefined, role: string | undefined | null): SettingsSection {
  const wanted = normalizeSettingsSection(raw);
  const visible = getVisibleSettingsNav(role).some((g) => g.items.some((i) => i.id === wanted));
  return wanted && visible ? wanted : defaultSettingsSection(role);
}
