import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/siteissue.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ projectId: string }> };

export const GET = withAuth(async (ctx, _req, context: P) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  return NextResponse.json(await Svc.listSiteIssues(ctx, projectId));
});

export const POST = withAuth(async (ctx, req, context: P) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { projectId } = await context.params;
  return NextResponse.json(await Svc.raiseSiteIssue(ctx, projectId, await req.json().catch(() => ({}))), { status: 201 });
});
