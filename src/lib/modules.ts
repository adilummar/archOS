/** The modules a firm can have. One list for the server check and the Super Admin switches. */
export interface ModuleInfo {
  key: string;
  label: string;
  /** false = the page shows sample figures or does not exist yet; a firm should not be sold it. */
  ready: boolean;
}

export const MODULES: ModuleInfo[] = [
  { key: "DASHBOARD", label: "Dashboard", ready: true },
  { key: "PROJECTS", label: "Projects", ready: true },
  { key: "TASKS", label: "Tasks", ready: true },
  { key: "STAFF", label: "Team and leave", ready: true },
  { key: "ATTENDANCE", label: "Attendance", ready: true },
  { key: "MEETINGS", label: "Meetings", ready: true },
  { key: "SITE_REPORTS", label: "Site visits", ready: true },
  { key: "ALERTS", label: "Alert Centre", ready: true },
  { key: "LEAVE", label: "Leave page", ready: true },
  { key: "MY_PERFORMANCE", label: "Performance on Me (turn on only after the owner signs off)", ready: true },
  { key: "TIME", label: "Time (retired)", ready: false },
  { key: "CRM", label: "CRM (leads and clients)", ready: true },
  { key: "FINANCE", label: "Finance (payment schedules and invoices)", ready: true },
  { key: "DOCUMENTS", label: "Documents", ready: false },
  { key: "RFI", label: "RFI", ready: false },
  { key: "VARIATION_ORDERS", label: "Variation orders", ready: false },
];

export const MODULE_KEYS: readonly string[] = MODULES.map((m) => m.key);
/** Older firms can still carry the name of a retired module (LEAVE_MANAGEMENT). Nothing reads it, and it goes with the next save. */
export const knownModules = (keys: string[]): string[] => keys.filter((k) => MODULE_KEYS.includes(k));
