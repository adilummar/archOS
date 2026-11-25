import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "TASKS");
  const taskId = (await context.params).taskId;
  const body = await req.json();

  if (!body.title || typeof body.title !== "string" || !body.title.trim()) {
    return NextResponse.json({ error: "Subtask title is required" }, { status: 400 });
  }

  const subtask = await TaskService.addSubtask(ctx, {
    taskId,
    title: body.title.trim(),
    createdById: ctx.userId,
    assignedToId: body.assignedToId || null,
  });

  return NextResponse.json(subtask, { status: 201 });
});
