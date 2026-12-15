import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitereport.service";
import { requireFeature } from "@/services/feature.service";

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.updateSiteReport(ctx, id, await req.json().catch(() => ({}))));
});

export const DELETE = withAuth(async (ctx, _req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.deleteSiteReport(ctx, id));
});
