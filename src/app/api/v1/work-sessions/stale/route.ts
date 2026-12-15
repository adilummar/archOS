import { NextRequest, NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as WorkSessionResolutionService from "@/services/work-session-resolution.service";

export const GET = withModule("TASKS", async (ctx, req: NextRequest | Request) => {
  try {
    const url = new URL(req.url);
    const userId = url.searchParams.get("userId") || undefined;
    const taskId = url.searchParams.get("taskId") || undefined;
    const projectId = url.searchParams.get("projectId") || undefined;

    const data = await WorkSessionResolutionService.listStaleSessions(ctx, {
      userId,
      taskId,
      projectId,
    });

    return NextResponse.json(data);
  } catch (error: any) {
    console.error("List stale sessions error:", error);
    const status = error.statusCode || error.status || 500;
    return NextResponse.json({ error: error.message || "Failed to list stale sessions", code: error.code }, { status });
  }
});
