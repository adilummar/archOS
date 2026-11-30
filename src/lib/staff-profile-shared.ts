/**
 * Client-safe pieces of the staff profile (no database imports): the employment types and labels, the status / role labels the Profile tab
 * shows, the photo resizer, and the diff that decides which fields a save actually sends.
 */
export const EMPLOYMENT_TYPES = ["full_time", "part_time", "intern", "contract"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_TYPE_LABEL: Record<EmploymentType, string> = { full_time: "Full-time", part_time: "Part-time", intern: "Intern", contract: "Contract" };
export const ROLE_LABEL: Record<string, string> = { admin: "Admin", super_admin: "Super admin", team_lead: "Team Lead", staff: "Staff", accounts: "Accounts" };

export type EmploymentStatus = "active" | "on_notice" | "inactive";
export function employmentStatus(userStatus: string | undefined, onNotice: boolean): EmploymentStatus {
  if (userStatus && userStatus !== "active") return "inactive";
  return onNotice ? "on_notice" : "active";
}
export const EMPLOYMENT_STATUS_LABEL: Record<EmploymentStatus, string> = { active: "Active", on_notice: "On notice", inactive: "Inactive" };

/** Only what changed, in the shape PATCH {action:"profile"} expects (blank = clear). `joinedAt` is never cleared (it cannot be empty). */
export function diffDetails(initial: Record<string, unknown>, now: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const a = initial[k] ?? (k === "onNotice" ? false : ""), b = now[k] ?? (k === "onNotice" ? false : "");
    if (a === b) continue;
    if (k === "joinedAt" && b === "") continue;
    out[k] = typeof b === "string" && b.trim() === "" ? null : b;
  }
  return out;
}

/** Resizes an image file to at most `max` px on its long side and returns a JPEG data URL (about 15-30 KB for a 256 px photo). */
export async function fileToResizedDataUrl(file: File, max = 256): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file");
  if (file.size > 10 * 1024 * 1024) throw new Error("That image is too large (max 10 MB)");
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not process the image");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  return canvas.toDataURL("image/jpeg", 0.82);
}

export interface ProfileView {
  employeeId: string | null; department: string | null; employmentType: EmploymentType | string | null;
  reportingManager: { id: string; name: string } | null; onNotice: boolean; photo: string | null;
  /** only for Admin and the person themselves; null otherwise (and `sensitiveVisible` is false) */
  dateOfBirth: string | null; emergencyContactName: string | null; emergencyContactPhone: string | null;
  sensitiveVisible: boolean;
}


/** What the Admin can still collect for a person / what a person can still add about themselves (drives the "complete your profile" hint). */
export function missingDetails(p: ProfileView, phone: string | null | undefined, mode: "admin" | "self"): string[] {
  const out: string[] = [];
  if (!phone) out.push("Phone number");
  if (!p.dateOfBirth) out.push("Date of birth");
  if (!p.emergencyContactName || !p.emergencyContactPhone) out.push("Emergency contact");
  if (!p.photo) out.push("Profile photo");
  if (mode === "admin") {
    if (!p.employeeId) out.push("Employee ID");
    if (!p.department) out.push("Department");
    if (!p.employmentType) out.push("Employment type");
    if (!p.reportingManager) out.push("Reporting manager");
  }
  return out;
}
