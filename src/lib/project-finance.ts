/**
 * Project finance visibility, in one place: ONLY Admin (and the platform super admin) may see or change what a project earns.
 * That is the project value, the agreed fee and the fee structure, and on a template the fee structure plus each stage's payment
 * milestone (flag + percentage). Team Leads, Staff and Accounts get these fields removed from every project / template payload the
 * server returns, and anything they send for them on a write is dropped. The separate Finance module (Admin + Accounts) is not part of
 * this rule.
 */

/** Only Admin sees project money. */
export function canViewProjectFinance(role: string | null | undefined): boolean {
  return role === "admin" || role === "super_admin";
}

const PROJECT_FINANCE_FIELDS = ["projectValue", "feeAgreed", "feeStructure"] as const;
const STAGE_FINANCE_FIELDS = ["isPaymentMilestone", "paymentPercentage"] as const;

function without<T extends object>(obj: T, keys: readonly string[]): T {
  const copy: Record<string, unknown> = { ...(obj as Record<string, unknown>) };
  for (const k of keys) delete copy[k];
  return copy as T;
}

/** A project row (or mapped project) as the caller may see it: money fields removed for everyone but Admin. */
export function redactProjectFinance<T extends object | null | undefined>(role: string | null | undefined, project: T): T {
  if (!project || canViewProjectFinance(role)) return project;
  return without(project as object, PROJECT_FINANCE_FIELDS) as T;
}

/** A write payload with the money fields dropped unless the caller is Admin (a Team Lead can never set or change them). */
export function stripProjectFinanceInput<T extends object>(role: string | null | undefined, data: T): T {
  if (canViewProjectFinance(role)) return data;
  return without(data, PROJECT_FINANCE_FIELDS);
}

/** A template (with its stages) as the caller may see it: fee structure and per-stage payment milestones removed for non-Admin. */
export function redactTemplateFinance<T extends { stages?: unknown }>(role: string | null | undefined, template: T): T {
  if (canViewProjectFinance(role)) return template;
  const t = without(template, ["feeStructure"]) as T & { stages?: Array<Record<string, unknown>> };
  if (Array.isArray(t.stages)) t.stages = t.stages.map((s) => without(s, STAGE_FINANCE_FIELDS));
  return t;
}
