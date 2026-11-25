import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitereport.service";
import { requireFeature } from "@/services/feature.service";

/** Firm-wide list, limited to the caller's scope. */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const q = new URL(req.url).searchParams;
  return NextResponse.json(await Svc.listSiteReports(ctx, { projectId: q.get("projectId") || undefined, siteVisitId: q.get("siteVisitId") || undefined }));
});
