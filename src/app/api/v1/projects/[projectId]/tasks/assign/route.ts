import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { requireFeature } from "@/services/feature.service";

/** Bulk-assign tasks of one project (across any milestones) to one staff member. All-or-nothing. */
export const POST = withAuth(async (ctx, req, context: { params: Promise<{ projectId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { projectId } = await context.params;
  const body = await req.json();
  const result = await TaskService.assignTasksBulk(ctx, projectId, body?.taskIds, body?.assigneeId);
  return NextResponse.json(result);
});
