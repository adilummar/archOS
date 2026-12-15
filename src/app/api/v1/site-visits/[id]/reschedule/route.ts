import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/sitevisit.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.rescheduleSiteVisit(ctx, id, await req.json().catch(() => ({}))));
});
