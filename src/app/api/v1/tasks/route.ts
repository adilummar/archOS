import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";
import { getAuthContext } from "@/services/auth.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "TASKS");
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId");
  // The firm always comes from the signed-in user, never from the address (a ?firmId= is ignored).
  const userId = url.searchParams.get("userId");
  
  if (projectId) {
    const tasks = await TaskService.getTasksByProject(ctx, projectId);
    return NextResponse.json(tasks);
  }
  
  if (userId) {
    const email = url.searchParams.get("userEmail") || undefined;
    const tasks = await TaskService.getTasksByUser(ctx, userId, ctx.firmId, email);
    return NextResponse.json(tasks);
  }
  
  const assignedOnlyParam = url.searchParams.get("assignedOnly");
  const assignedOnly = assignedOnlyParam !== null ? assignedOnlyParam !== "false" : true;
  
  // Default to all tasks by firm
  let tasks = [];
  if (ctx.role === 'admin' || ctx.role === 'super_admin' || ctx.role === 'accounts') {
     // Perf audit C7: opt-in slim payload. Without ?view=list the response is unchanged.
     tasks = url.searchParams.get("view") === "list"
       ? await TaskService.getTaskListView(ctx, ctx.firmId, { assignedOnly })
       : await TaskService.getAllTasksByFirm(ctx, ctx.firmId, { assignedOnly });
  } else if (ctx.role === 'team_lead') {
     // Scope: assigneeId = me OR project in leadProjectScope(me); every status; same slim shape as Admin with ?view=list.
     tasks = url.searchParams.get("view") === "list"
       ? await TaskService.getTaskListView(ctx, ctx.firmId, { assignedOnly })
       : await TaskService.getAllTasksByFirm(ctx, ctx.firmId, { assignedOnly });
  } else {
     tasks = await TaskService.getStaffAssignedTasks(ctx, ctx.userId);
  }
  return NextResponse.json(tasks);
});

export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "TASKS");
  const data = await req.json();
  const task = await TaskService.createTask(ctx, data);
  return NextResponse.json(task, { status: 201 });
});
