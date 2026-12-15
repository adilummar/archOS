import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as WorkTime from "@/services/work-time.service";
import { requireFeature } from "@/services/feature.service";

/** Tracked work time per task (Admin / Accounts / Team Lead). Optional ?projectId= narrows it to one project. */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "TASKS");
  const projectId = new URL(req.url).searchParams.get("projectId") || undefined;
  return NextResponse.json(await WorkTime.getTaskWorkTimes(ctx, { projectId }));
});
