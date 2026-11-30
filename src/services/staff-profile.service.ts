/**
 * Personal and employment details of a team member (table "UserProfile", one row per person, created on first save).
 *
 * Who may do what (the rules the UI mirrors but never replaces):
 *  - Admin: read and change every field of anyone in the firm (plus date of joining and phone).
 *  - The person themselves (Staff, Team Lead, Accounts): read their own; change ONLY their personal details: phone, date of birth, emergency
 *    contact and photo. Employee id, department, employment type, reporting manager and employment status are set by the Admin.
 *  - Everybody else who may open the profile (a Team Lead for someone on their projects, Accounts): employment details and photo only. Date of
 *    birth and emergency contact never leave the server for them.
 * The firm always comes from the caller, never from the request; RLS (firm_isolation) is the last line.
 */
import type { AuthTx } from "@/lib/db-tx";
import { withAuthTx } from "@/lib/db-tx";
import type { AuthContext } from "./auth.service";

import { EMPLOYMENT_TYPES, type EmploymentType, type ProfileView } from "@/lib/staff-profile-shared";
export { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABEL, missingDetails, type EmploymentType, type ProfileView } from "@/lib/staff-profile-shared";

/** Fields a person may change about themselves (phone lives on User, the rest on UserProfile). */
export const SELF_FIELDS = ["phone", "dateOfBirth", "emergencyContactName", "emergencyContactPhone", "photo"] as const;
/** Fields only the Admin may change (on top of the self fields). joinedAt lives on User. */
export const ADMIN_ONLY_FIELDS = ["employeeId", "department", "employmentType", "reportingManagerId", "onNotice", "joinedAt"] as const;
const ALL_FIELDS: readonly string[] = [...SELF_FIELDS, ...ADMIN_ONLY_FIELDS];

export const MAX_PHOTO_CHARS = 220_000;
const PHONE_RE = /^[0-9+()\-\s.]{5,30}$/;
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const httpError = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

const todayUtc = () => new Date().toISOString().slice(0, 10);
function assertRealDate(value: string, what: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw httpError(`${what} must be a date (YYYY-MM-DD)`, 400);
  const d = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw httpError(`${what} is not a real date`, 400);
  if (value < "1900-01-01") throw httpError(`${what} is too far in the past`, 400);
}

function text(v: unknown, max: number, label: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") throw httpError(`${label} must be text`, 400);
  const t = v.trim();
  if (!t) return null;
  if (t.length > max) throw httpError(`${label} is too long (max ${max} characters)`, 400);
  return t;
}

export interface NormalizedPatch {
  /** columns of UserProfile */
  profile: Record<string, string | boolean | null>;
  /** columns of User */
  user: { phone?: string | null; joinedAt?: Date };
  /** names of the fields that were part of the request (for the activity log; never the values) */
  fields: string[];
  reportingManagerId: string | null | undefined;
}

/**
 * Validates and normalises a profile request. `mode` decides which fields are allowed: a field outside it is a 403 (never silently dropped, so the
 * client learns it was refused). Pure apart from the Admin check of the reporting manager, which the caller performs with the returned id.
 */
export function normalizeProfilePatch(input: Record<string, unknown>, mode: "admin" | "self"): NormalizedPatch {
  const allowed = mode === "admin" ? ALL_FIELDS : (SELF_FIELDS as readonly string[]);
  const out: NormalizedPatch = { profile: {}, user: {}, fields: [], reportingManagerId: undefined };
  for (const key of ALL_FIELDS) {
    if (!(key in input) || input[key] === undefined) continue;
    if (!allowed.includes(key)) throw httpError("You can only change your own personal details (phone, date of birth, emergency contact, photo)", 403);
    const v = input[key];
    out.fields.push(key);
    switch (key) {
      case "phone": {
        const t = text(v, 30, "Phone");
        if (t !== null && !PHONE_RE.test(t)) throw httpError("Phone number looks invalid", 400);
        out.user.phone = t;
        break;
      }
      case "emergencyContactPhone": {
        const t = text(v, 30, "Emergency contact phone");
        if (t !== null && !PHONE_RE.test(t)) throw httpError("Emergency contact phone looks invalid", 400);
        out.profile.emergencyContactPhone = t;
        break;
      }
      case "emergencyContactName": out.profile.emergencyContactName = text(v, 80, "Emergency contact name"); break;
      case "dateOfBirth": {
        const t = text(v, 10, "Date of birth");
        if (t !== null) {
          assertRealDate(t, "Date of birth");
          if (t > todayUtc()) throw httpError("Date of birth cannot be in the future", 400);
        }
        out.profile.dateOfBirth = t;
        break;
      }
      case "photo": {
        if (v === null || v === "") { out.profile.photo = null; break; }
        if (typeof v !== "string" || !PHOTO_RE.test(v)) throw httpError("Photo must be a JPEG, PNG or WebP image", 400);
        if (v.length > MAX_PHOTO_CHARS) throw httpError("Photo is too large; choose a smaller image", 400);
        out.profile.photo = v;
        break;
      }
      case "employeeId": out.profile.employeeId = text(v, 32, "Employee ID"); break;
      case "department": out.profile.department = text(v, 60, "Department"); break;
      case "employmentType": {
        if (v === null || v === "") { out.profile.employmentType = null; break; }
        if (typeof v !== "string" || !(EMPLOYMENT_TYPES as readonly string[]).includes(v)) throw httpError("Employment type must be full-time, part-time, intern or contract", 400);
        out.profile.employmentType = v;
        break;
      }
      case "reportingManagerId": {
        const t = text(v, 64, "Reporting manager");
        out.reportingManagerId = t;
        break;
      }
      case "onNotice": {
        if (typeof v !== "boolean") throw httpError("On notice must be true or false", 400);
        out.profile.onNotice = v;
        break;
      }
      case "joinedAt": {
        const t = text(v, 10, "Date of joining");
        if (t === null) throw httpError("Date of joining cannot be empty", 400);
        assertRealDate(t, "Date of joining");
        out.user.joinedAt = new Date(t + "T00:00:00.000Z");
        break;
      }
    }
  }
  return out;
}

/** True when `candidate` (or anyone above them) reports to `userId`: setting that manager would create a loop. */
async function wouldCreateLoop(tx: AuthTx, firmId: string, userId: string, candidate: string): Promise<boolean> {
  let cur: string | null = candidate;
  for (let hops = 0; cur && hops < 25; hops++) {
    if (cur === userId) return true;
    const row: { reportingManagerId: string | null } | null = await tx.userProfile.findFirst({ where: { userId: cur, firmId }, select: { reportingManagerId: true } });
    cur = row?.reportingManagerId ?? null;
  }
  return false;
}

/** Saves a validated request for `userId`. Caller has already decided `mode` and that the target is in the caller's firm. */
export async function applyProfilePatchTx(tx: AuthTx, ctx: AuthContext, userId: string, input: Record<string, unknown>, mode: "admin" | "self") {
  const n = normalizeProfilePatch(input, mode);
  if (n.fields.length === 0) throw httpError("Nothing to update", 400);

  if (n.reportingManagerId) {
    if (n.reportingManagerId === userId) throw httpError("A person cannot report to themselves", 400);
    const mgr = await tx.user.findFirst({ where: { id: n.reportingManagerId, firmId: ctx.firmId, status: "active" }, select: { id: true } });
    if (!mgr) throw httpError("Reporting manager not found in this firm (or not active)", 400);
    if (await wouldCreateLoop(tx, ctx.firmId, userId, n.reportingManagerId)) throw httpError("That would make two people report to each other", 400);
  }
  const profileData: Record<string, unknown> = { ...n.profile };
  if (n.reportingManagerId !== undefined) profileData.reportingManagerId = n.reportingManagerId;

  if (Object.keys(profileData).length > 0) {
    try {
      await tx.userProfile.upsert({
        where: { userId },
        create: { userId, firmId: ctx.firmId, ...profileData },
        update: profileData,
      });
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === "P2002") throw httpError("That Employee ID is already used by another team member", 409);
      throw err;
    }
  }
  if (Object.keys(n.user).length > 0) await tx.user.update({ where: { id: userId }, data: n.user });

  await tx.activityLog.create({
    data: { firmId: ctx.firmId, userId: ctx.userId, entity: "user", entityId: userId, action: "profile_updated", description: userId === ctx.userId ? "Updated own profile details" : "Updated profile details", metadata: { fields: n.fields, by: mode } },
  });
  return n.fields;
}

/** The profile as `ctx` may see it. Date of birth and emergency contact are included only for Admin and the person themselves. */
export async function getProfileTx(tx: AuthTx, ctx: AuthContext, userId: string): Promise<ProfileView> {
  const row = await tx.userProfile.findFirst({ where: { userId, firmId: ctx.firmId }, include: { reportingManager: { select: { id: true, name: true } } } });
  const sensitiveVisible = ctx.role === "admin" || ctx.userId === userId;
  return {
    employeeId: row?.employeeId ?? null,
    department: row?.department ?? null,
    employmentType: (row?.employmentType as EmploymentType | null) ?? null,
    reportingManager: row?.reportingManager ?? null,
    onNotice: row?.onNotice ?? false,
    photo: row?.photo ?? null,
    dateOfBirth: sensitiveVisible ? row?.dateOfBirth ?? null : null,
    emergencyContactName: sensitiveVisible ? row?.emergencyContactName ?? null : null,
    emergencyContactPhone: sensitiveVisible ? row?.emergencyContactPhone ?? null : null,
    sensitiveVisible,
  };
}

/** PATCH {action:"profile"}: Admin any person (all fields), a person themselves (personal fields only), anyone else is refused (404, like the profile). */
export async function updateProfile(ctx: AuthContext, userId: string, input: Record<string, unknown>) {
  const isSelf = ctx.userId === userId;
  if (ctx.role !== "admin" && !isSelf) throw httpError("Staff member not found", 404);
  const mode: "admin" | "self" = ctx.role === "admin" ? "admin" : "self";
  return withAuthTx(ctx, async (tx) => {
    const target = await tx.user.findFirst({ where: { id: userId, firmId: ctx.firmId }, select: { id: true } });
    if (!target) throw httpError("Staff member not found", 404);
    await applyProfilePatchTx(tx, ctx, userId, input, mode);
    return getProfileTx(tx, ctx, userId);
  });
}
