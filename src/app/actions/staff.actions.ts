"use server";
import { getSession } from "@/lib/session";
import { getSessionAuthContext } from "@/services/auth.service";
import { revalidatePath } from "next/cache";
import * as Service from "@/services/staff.service";
import * as UserService from "@/services/user.service";
import { assertPassword } from "@/lib/password-policy";

async function getCtx() {
  const session = await getSession();
  if (!session.userId) throw new Error("Unauthorized");
  return getSessionAuthContext(session);
}

/** @deprecated Migrated to TanStack Query */
export async function getStaffWithAttendance(firmId: string, userEmail?: string) {
  const ctx = await getCtx();
  const result = await Service.getStaffWithAttendance(ctx, firmId, userEmail);
  return result;
}

/** @deprecated Migrated to TanStack Query */
export async function getTeamLeadStaffWithAttendance(leadId: string, userEmail?: string) {
  const ctx = await getCtx();
  const result = await Service.getTeamLeadStaffWithAttendance(ctx, leadId, userEmail);
  return result;
}

/** @deprecated Migrated to TanStack Query */
export async function getStaffProfile(userId: string) {
  const ctx = await getCtx();
  const result = await Service.getStaffProfile(ctx, userId);
  return result;
}

/** @deprecated Migrated to TanStack Query. Use POST /api/v1/staff instead. */
export async function addStaffMember(data: any) {
  throw new Error("DEPRECATED: Use /api/v1/staff endpoint to create staff. This server action bypasses RLS and is disabled.");
}

/** @deprecated Migrated to TanStack Query */
export async function editStaffMember(
  userId: string,
  data: {
    name?: string;
    email?: string;
    designation?: string;
    role?: string;
    costRatePerHour?: number;
    phone?: string;
    crmAccess?: boolean;
  }
) {
  const ctx = await getCtx();
  const updated = await UserService.updateUser(ctx, userId, {
    name: data.name,
    email: data.email,
    designation: data.designation,
    role: data.role,
    costRatePerHour: data.costRatePerHour,
    phone: data.phone,
    crmAccess: data.crmAccess,
  });

  revalidatePath("/[firmSlug]/settings", "page");
  revalidatePath("/[firmSlug]/staff", "page");
  return updated;
}

/** @deprecated Migrated to TanStack Query */
export async function suspendStaffMember(staffId: string) {
  const ctx = await getCtx();
  const updated = await UserService.updateUser(ctx, staffId, { status: "discontinued" });
  revalidatePath("/[firmSlug]/staff", "page");
  return updated;
}

/** @deprecated Migrated to TanStack Query */
export async function unsuspendStaffMember(staffId: string) {
  const ctx = await getCtx();
  const updated = await UserService.updateUser(ctx, staffId, { status: "active" });
  revalidatePath("/[firmSlug]/staff", "page");
  return updated;
}

/** @deprecated Migrated to TanStack Query */
export async function changeStaffPassword(staffId: string, newPassword: string) {
  const ctx = await getCtx();
  await UserService.updateUser(ctx, staffId, { password: assertPassword(newPassword) });
  return { ok: true };
}
