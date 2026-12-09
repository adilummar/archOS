import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { setProjectInactiveDays } from "@/services/alert.service";
import { requireFeature } from "@/services/feature.service";

/** Admin only: { projectId, days } sets a project's own inactivity limit (1-365); days null = the firm default. */
export const PUT = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "ALERTS");
  return NextResponse.json(await setProjectInactiveDays(ctx, await req.json().catch(() => ({}))));
});
