import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/siteissue.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ id: string }> };

/** Body { siteVisitId, checked }: tick (true, default) or untick the issue as re-checked on that visit. */
export const POST = withAuth(async (ctx, req, context: P) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.setIssueCheck(ctx, id, await req.json().catch(() => ({}))));
});
