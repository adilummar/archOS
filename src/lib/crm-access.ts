/**
 * Who may use Leads (module CRM), owner 2026-12-17 (audit ROLE-05): Admins, and anyone an Admin has given access to (User.crmAccess).
 * Pure, so the server checks, the page guard and the menu agree.
 */
export function canUseCrm(role: string | null | undefined, crmAccess: boolean | null | undefined): boolean {
  return role === "admin" || role === "super_admin" || crmAccess === true;
}
