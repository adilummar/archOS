import { NextResponse } from 'next/server';
import { withModule } from '@/lib/api-utils';
import * as TaskService from '@/services/task.service';

export const GET = withModule("TASKS", async (ctx) => {
  const tasks = await TaskService.getTeamLeadActiveTasks(ctx, ctx.userId);
  return NextResponse.json(tasks);
});
