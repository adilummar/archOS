import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const projectId = (await context.params).projectId;
  const stages = await ProjectService.getProjectStages(ctx, projectId);
  return NextResponse.json(stages);
});

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const projectId = (await context.params).projectId;
  const body = await req.json();

  if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
    return NextResponse.json({ error: "Stage name is required" }, { status: 400 });
  }

  const stage = await ProjectService.createProjectStage(ctx, {
    projectId,
    name: body.name,
    order: body.order !== undefined ? Number(body.order) : undefined,
    description: body.description,
    isClientApprovalRequired: body.isClientApprovalRequired,
    plannedEndDate: body.plannedEndDate ? new Date(body.plannedEndDate) : undefined,
  });

  return NextResponse.json(stage, { status: 201 });
});

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const projectId = (await context.params).projectId;
  const body = await req.json();

  if (!body.orderedStageIds || !Array.isArray(body.orderedStageIds) || body.orderedStageIds.length === 0) {
    return NextResponse.json({ error: "orderedStageIds array is required for reordering" }, { status: 400 });
  }

  const stages = await ProjectService.reorderProjectStages(ctx, projectId, body.orderedStageIds);
  return NextResponse.json(stages);
});
