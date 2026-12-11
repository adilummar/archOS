import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as StaffService from "@/services/staff.service";
import * as UserService from "@/services/user.service";
import * as StaffProfileService from "@/services/staff-profile.service";
import { assertPassword } from "@/lib/password-policy";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "STAFF");
  const { id } = await context.params;
  const data = await StaffService.getStaffProfile(ctx, id);
  return NextResponse.json(data);
});

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "STAFF");
  const { id } = await context.params;
  const data = await req.json();

  // Personal and employment details: Admin (everything) or the person themselves (personal details only); the service decides.
  if (data.action === "profile") {
    const { action: _action, firmId: _firmId, ...fields } = data;
    void _action; void _firmId;
    const res = await StaffProfileService.updateProfile(ctx, id, fields);
    return NextResponse.json(res);
  }

  if (data.action === "suspend" || data.action === "deactivate") {
    const res = await UserService.updateUser(ctx, id, { status: "discontinued" });
    return NextResponse.json(res);
  }
  
  if (data.action === "unsuspend" || data.action === "reactivate") {
    const res = await UserService.updateUser(ctx, id, { status: "active" });
    return NextResponse.json(res);
  }

  if (data.action === "password") {
    if (ctx.role !== "admin") throw new Error("Forbidden: Only admins can change staff passwords");
    const res = await UserService.updateUser(ctx, id, { password: assertPassword(data.password) });
    return NextResponse.json(res);
  }

  if (
    data.action === "edit" ||
    data.action === "credentials" ||
    data.name !== undefined ||
    data.email !== undefined ||
    data.phone !== undefined ||
    data.designation !== undefined ||
    data.role !== undefined ||
    data.costRatePerHour !== undefined ||
    data.password !== undefined ||
    data.status !== undefined
  ) {
    const res = await UserService.updateUser(ctx, id, data);
    return NextResponse.json(res);
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
});

