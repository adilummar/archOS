import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getMeetingClashes } from "@/services/sitevisit-clash.service";
import { requireFeature } from "@/services/feature.service";

/** Warn-only clash check for scheduling a meeting: leave, task deadlines and other bookings of the project's members on one day. */
export const GET = withAuth(async (ctx, req, context: { params: Promise<{ projectId: string }> }) => {
  await requireFeature(ctx, "MEETINGS");
  const { projectId } = await context.params;
  const q = new URL(req.url).searchParams;
  return NextResponse.json(await getMeetingClashes(ctx, projectId, { date: q.get("date"), excludeId: q.get("excludeId") }));
});
