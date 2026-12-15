import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const stageId = (await context.params).stageId;
  const body = await req.json();

  const stage = await ProjectService.updateProjectStage(ctx, stageId, {
    name: body.name,
    description: body.description,
    order: body.order !== undefined ? Number(body.order) : undefined,
    isClientApprovalRequired: body.isClientApprovalRequired,
    expectedUpdatedAt: body.expectedUpdatedAt,
  });

  return NextResponse.json(stage);
});

export const DELETE = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const stageId = (await context.params).stageId;
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") || "archive"; // default to safe archive

  if (mode === "hard") {
    const res = await ProjectService.deleteProjectStage(ctx, stageId);
    return NextResponse.json(res);
  } else {
    const stage = await ProjectService.archiveProjectStage(ctx, stageId);
    return NextResponse.json(stage);
  }
});
