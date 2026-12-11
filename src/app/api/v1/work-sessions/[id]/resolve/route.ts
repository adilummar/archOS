import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as WorkSessionResolutionService from "@/services/work-session-resolution.service";

export const dynamic = "force-dynamic";

export const POST = withModule("TASKS", async (ctx, req, context: any) => {
  try {
    const params = await context.params;
    const sessionId = params.id;
    const body = await req.json().catch(() => ({}));

    const result = await WorkSessionResolutionService.resolveStaleSessionOptionA(ctx, sessionId, {
      adjustedEndedAt: body.adjustedEndedAt,
      reason: body.reason,
      acknowledgedOverlap: body.acknowledgedOverlap,
      expectedStartedAt: body.expectedStartedAt,
    });

    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Resolve work session error:", error);
    const status = error.statusCode || error.status || 500;
    return NextResponse.json(
      {
        error: error.message || "Failed to resolve work session",
        code: error.code,
        affectedSessions: error.affectedSessions,
      },
      { status }
    );
  }
});
