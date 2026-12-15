import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitevisit.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, _req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.getSiteVisit(ctx, id));
});

/** Edit the details of a scheduled record (date / time go through /reschedule). */
export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.updateSiteVisit(ctx, id, await req.json().catch(() => ({}))));
});

/** Permanent delete: Admin only, cancelled records or a never-rescheduled scheduled one; never a held one. */
export const DELETE = withAuth(async (ctx, _req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.deleteSiteVisit(ctx, id));
});
