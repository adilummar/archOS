import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as LeavePolicy from "@/services/leave-policy.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** Admin changes one person's allowance for one type and leave year. */
export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "STAFF");
  return NextResponse.json(await LeavePolicy.setAllowance(ctx, await req.json()), { status: 201 });
});
