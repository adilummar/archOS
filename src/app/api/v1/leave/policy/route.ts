import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as LeavePolicy from "@/services/leave-policy.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** The firm's leave policy (types, leave year, half days ...). Everybody in the firm may read it: the request form needs it. */
export const GET = withAuth(async (ctx) => {
  await requireFeature(ctx, "STAFF");
  return NextResponse.json(await LeavePolicy.getLeavePolicy(ctx));
});

/** Admin saves the leave policy. */
export const PUT = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "STAFF");
  return NextResponse.json(await LeavePolicy.updateLeavePolicy(ctx, await req.json()));
});
