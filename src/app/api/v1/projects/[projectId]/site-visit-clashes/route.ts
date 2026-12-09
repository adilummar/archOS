import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getSiteVisitClashes } from "@/services/sitevisit-clash.service";
import { requireFeature } from "@/services/feature.service";

/** Warn-only clash check for scheduling a site visit: leave, task deadlines and other bookings of the project's members on one day. */
export const GET = withAuth(async (ctx, req, context: { params: Promise<{ projectId: string }> }) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  const q = new URL(req.url).searchParams;
  return NextResponse.json(await getSiteVisitClashes(ctx, projectId, { date: q.get("date"), excludeId: q.get("excludeId") }));
});
