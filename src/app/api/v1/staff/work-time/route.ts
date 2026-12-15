import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as WorkTime from "@/services/work-time.service";
import { requireFeature } from "@/services/feature.service";

/** Tracked work time per team member, by project (Admin / Accounts / Team Lead). Optional ?userId= for one person. */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "STAFF");
  const userId = new URL(req.url).searchParams.get("userId") || undefined;
  return NextResponse.json(await WorkTime.getStaffWorkTime(ctx, { userId }));
});
