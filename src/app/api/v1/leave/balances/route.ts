import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as LeavePolicy from "@/services/leave-policy.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** ?year= leave year (default: the current one). ?userId= one person with the history behind the numbers; without it, the table. */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "STAFF");
  const { searchParams } = new URL(req.url);
  const year = searchParams.get("year") || undefined;
  const userId = searchParams.get("userId");
  return NextResponse.json(userId ? await LeavePolicy.getPersonLeave(ctx, userId, { year }) : await LeavePolicy.getLeaveBalances(ctx, { year }));
});
