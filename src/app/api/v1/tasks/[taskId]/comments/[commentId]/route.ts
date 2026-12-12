import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskCommentService from "@/services/task-comment.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** Delete (soft) a comment: its author or an Admin. */
export const DELETE = withAuth(async (ctx, _req, context: { params: Promise<{ taskId: string; commentId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId, commentId } = await context.params;
  return NextResponse.json(await TaskCommentService.deleteTaskComment(ctx, taskId, commentId));
});
