/** Who may create, change or delete project templates. Shared by the Settings screen and the server (audit ROLE-01). */
export function canManageTemplates(role: string | null | undefined): boolean {
  return role === "admin" || role === "super_admin";
}
