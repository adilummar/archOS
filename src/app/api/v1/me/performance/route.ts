import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { requireFeature } from "@/services/feature.service";
import { getMyPerformance } from "@/services/me-work.service";

export const dynamic = "force-dynamic";

/**
 * The caller's own on-time % and rework (Me page). Off until the firm has the MY_PERFORMANCE module, which Super Admin turns on
 * only after the owner signs off the formulas (docs/ME_TAB_PLAN.md step 6). Same period params as /api/v1/me/work.
 */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "TASKS");
  await requireFeature(ctx, "MY_PERFORMANCE");
  const { searchParams } = new URL(req.url);
  return NextResponse.json(await getMyPerformance(ctx, { from: searchParams.get("from"), to: searchParams.get("to"), preset: searchParams.get("preset") }));
});
