import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const stageId = (await context.params).stageId;
  const body = await req.json();

  if (!body.orderedTaskIds || !Array.isArray(body.orderedTaskIds) || body.orderedTaskIds.length === 0) {
    return NextResponse.json({ error: "orderedTaskIds array is required for reordering" }, { status: 400 });
  }

  const tasks = await TaskService.reorderStageTasks(ctx, stageId, body.orderedTaskIds);
  return NextResponse.json(tasks);
});
