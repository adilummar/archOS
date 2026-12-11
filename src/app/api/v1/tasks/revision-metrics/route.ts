import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";

export const dynamic = "force-dynamic";

export const GET = withModule("TASKS", async (ctx) => {
  return NextResponse.json(await TaskService.getRevisionMetrics(ctx));
});
