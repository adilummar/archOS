import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, _req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  return NextResponse.json(await TaskService.getProjectWorkTime(ctx, params.projectId));
});
