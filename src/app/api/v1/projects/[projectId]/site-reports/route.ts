import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitereport.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  const siteVisitId = new URL(req.url).searchParams.get("siteVisitId") || undefined;
  return NextResponse.json(await Svc.listSiteReports(ctx, { projectId, siteVisitId }));
});

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  return NextResponse.json(await Svc.createSiteReport(ctx, projectId, await req.json().catch(() => ({}))), { status: 201 });
});
