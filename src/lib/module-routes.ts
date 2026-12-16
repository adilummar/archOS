/**
 * Which module a firm page belongs to, by the first segment after the firm slug, so deep links such as
 * /<firm>/finance/invoices/<id> count as Finance too (audit ISO-03). "A|B" means either module opens the page.
 * The APIs check the module themselves (requireFeature); this only keeps people off pages that would not work.
 */
const MODULE_BY_SEGMENT: Record<string, string> = {
  dashboard: "DASHBOARD",
  staff: "STAFF",
  projects: "PROJECTS",
  tasks: "TASKS",
  attendance: "ATTENDANCE",
  time: "TIME",
  leave: "LEAVE",
  meetings: "MEETINGS",
  rfi: "RFI",
  "site-reports": "SITE_REPORTS",
  crm: "CRM",
  clients: "CRM|FINANCE",
  finance: "FINANCE",
  expenses: "FINANCE",
  "change-requests": "CHANGE_REQUESTS",
  "variation-orders": "FINANCE",
};

/** The module (or "A|B") a firm page needs, or null when any signed-in user may open it. `pathname` starts with /<firmSlug>. */
export function requiredFeatureForPath(pathname: string): string | null {
  const segment = pathname.split("/").filter(Boolean)[1] ?? "";
  return Object.prototype.hasOwnProperty.call(MODULE_BY_SEGMENT, segment) ? MODULE_BY_SEGMENT[segment] : null;
}

export function firmHasModuleFor(pathname: string, enabledFeatures: readonly string[]): boolean {
  const need = requiredFeatureForPath(pathname);
  return !need || need.split("|").some((f) => enabledFeatures.includes(f));
}
