import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as LogService from "@/services/log.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const logs = await LogService.getProjectLogs(ctx, params.projectId, 50);
  return NextResponse.json(logs);
});
