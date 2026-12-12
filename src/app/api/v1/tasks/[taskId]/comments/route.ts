import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskCommentService from "@/services/task-comment.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** Comments on a task, oldest first, plus the people who may be @mentioned. Same access as task history. */
export const GET = withAuth(async (ctx, _req, context: { params: Promise<{ taskId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  return NextResponse.json(await TaskCommentService.listTaskComments(ctx, taskId));
});

/** Post a comment: { body, mentionedUserIds? }. */
export const POST = withAuth(async (ctx, req, context: { params: Promise<{ taskId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  const input = await req.json().catch(() => ({}));
  const comment = await TaskCommentService.addTaskComment(ctx, taskId, {
    body: input?.body,
    mentionedUserIds: input?.mentionedUserIds,
  });
  return NextResponse.json(comment, { status: 201 });
});
