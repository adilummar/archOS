import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "TASKS");
  const taskId = (await context.params).taskId;
  const body = await req.json().catch(() => ({}));
  const reason = body?.reason;

  if (!reason || typeof reason !== "string" || !reason.trim()) {
    return NextResponse.json({ error: "Cancellation reason is required" }, { status: 400 });
  }

  try {
    const task = await TaskService.cancelTask(ctx, taskId, reason.trim());
    return NextResponse.json({ success: true, task });
  } catch (err: any) {
    const status = err.message?.includes("Unauthorized") ? 403 : 400;
    return NextResponse.json({ error: err.message || "Failed to cancel task" }, { status });
  }
});
