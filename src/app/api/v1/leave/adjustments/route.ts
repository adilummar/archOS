import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as LeavePolicy from "@/services/leave-policy.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** Extra leave (+ given / − taken back) with a reason. Admin; a Team Lead for their team when the firm allows it. */
export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "STAFF");
  return NextResponse.json(await LeavePolicy.addAdjustment(ctx, await req.json()), { status: 201 });
});
