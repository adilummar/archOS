import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as WorkSessionResolutionService from "@/services/work-session-resolution.service";

export const dynamic = "force-dynamic";

export const POST = withModule("TASKS", async (ctx, req, context: any) => {
  try {
    const params = await context.params;
    const declarationId = params.id;
    const body = await req.json().catch(() => ({}));

    const result = await WorkSessionResolutionService.reviewDeclaration(ctx, declarationId, {
      decision: body.decision,
      reviewReason: body.reviewReason,
      acknowledgedOverlap: body.acknowledgedOverlap,
    });

    return NextResponse.json(result);
  } catch (error: any) {
    console.error("Review declaration error:", error);
    const status = error.statusCode || error.status || 500;
    return NextResponse.json(
      {
        error: error.message || "Failed to review declaration",
        code: error.code,
        affectedSessions: error.affectedSessions,
      },
      { status }
    );
  }
});
