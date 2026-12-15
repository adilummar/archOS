import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitevisit.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  const status = new URL(req.url).searchParams.get("status") || undefined;
  return NextResponse.json(await Svc.listSiteVisits(ctx, { projectId, status }));
});

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  return NextResponse.json(await Svc.createSiteVisit(ctx, projectId, await req.json().catch(() => ({}))), { status: 201 });
});
