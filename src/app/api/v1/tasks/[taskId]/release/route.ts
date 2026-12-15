import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

type RouteContext = { params: Promise<{ taskId: string }> };

/**
 * Release ONE locked task for work ahead of the sequence (Admin or the project's Team Lead). It only changes that
 * task's status from 'future' to 'todo': it never starts the task, activates a milestone or unlocks other tasks.
 * The assignee must still click Start Task. Authorization is enforced in the service, not by the UI.
 */
export const POST = withAuth(async (ctx, _req, context: RouteContext) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  const task = await TaskService.releaseTask(ctx, taskId);
  return NextResponse.json(task);
});

/** Lock a released task again, while it has not been started and has no recorded work. */
export const DELETE = withAuth(async (ctx, _req, context: RouteContext) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  const task = await TaskService.relockTask(ctx, taskId);
  return NextResponse.json(task);
});
