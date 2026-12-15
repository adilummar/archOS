import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

/**
 * Assign / reassign ONE task to a staff member, from any milestone, in any order. Independent of the sequential
 * workflow: only the assignee changes (never status, progress, due date or milestone activation).
 */
export const POST = withAuth(async (ctx, req, context: { params: Promise<{ taskId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  const body = await req.json();
  const task = await TaskService.assignTask(ctx, taskId, body?.assigneeId);
  return NextResponse.json(task);
});
