import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as WorkSessionResolutionService from "@/services/work-session-resolution.service";

export const dynamic = "force-dynamic";

export const POST = withModule("TASKS", async (ctx, req, context: any) => {
  try {
    const params = await context.params;
    const body = await req.json().catch(() => ({}));
    const result = await WorkSessionResolutionService.withdrawDeclaration(ctx, params.id, body.note);
    return NextResponse.json(result);
  } catch (error: any) {
    const status = error.statusCode || error.status || 500;
    return NextResponse.json({ error: error.message || "Failed to withdraw declaration", code: error.code }, { status });
  }
});
