import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** Chronological task history, work sessions and timing summary. Admin / project lead / assignee only. */
export const GET = withAuth(async (ctx, _req, context: { params: Promise<{ taskId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  return NextResponse.json(await TaskService.getTaskHistory(ctx, taskId));
});
