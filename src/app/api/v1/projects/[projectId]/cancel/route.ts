import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const body = await req.json().catch(() => ({}));
  const reason = body?.reason;

  if (!reason || typeof reason !== "string" || !reason.trim()) {
    return NextResponse.json(
      { error: "A cancellation reason is required" },
      { status: 400 }
    );
  }

  try {
    const project = await ProjectService.cancelProject(ctx, params.projectId, reason.trim());
    return NextResponse.json({ success: true, project });
  } catch (err: any) {
    const status = err.message?.includes("Unauthorized")
      ? 403
      : err.message?.includes("already cancelled")
      ? 400
      : err.message?.includes("not found")
      ? 404
      : 500;
    return NextResponse.json({ error: err.message || "Failed to cancel project" }, { status });
  }
});
