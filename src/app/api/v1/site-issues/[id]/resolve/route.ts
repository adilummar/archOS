import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/siteissue.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ id: string }> };

export const POST = withAuth(async (ctx, req, context: P) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.resolveSiteIssue(ctx, id, await req.json().catch(() => ({}))));
});
