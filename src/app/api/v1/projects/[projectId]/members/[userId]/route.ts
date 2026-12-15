import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const body = await req.json();

  if (body.action === "deactivate") {
    const result = await ProjectService.removeStaffFromProject(ctx, params.projectId, params.userId);
    return NextResponse.json(result);
  }

  if (body.action === "reactivate") {
    const result = await ProjectService.reactivateStaffInProject(ctx, params.projectId, params.userId);
    return NextResponse.json(result);
  }

  return NextResponse.json({ error: "Invalid action. Supported: deactivate, reactivate" }, { status: 400 });
});

export const DELETE = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  // DELETE executes soft-deactivation to preserve auditability and never physically delete
  const result = await ProjectService.removeStaffFromProject(ctx, params.projectId, params.userId);
  return NextResponse.json(result);
});
