import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitevisit.service";
import { requireFeature } from "@/services/feature.service";

/** Firm-wide list, limited to the caller's scope (Admin all, Team Lead their projects, Staff their projects). */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const q = new URL(req.url).searchParams;
  return NextResponse.json(await Svc.listSiteVisits(ctx, { projectId: q.get("projectId") || undefined, status: q.get("status") || undefined, from: q.get("from") || undefined, to: q.get("to") || undefined }));
});
