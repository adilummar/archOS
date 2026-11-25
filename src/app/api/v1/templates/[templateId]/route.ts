import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";
import type { UpdateTemplateInput } from "@/lib/project-template";

export const dynamic = "force-dynamic";

export const PATCH = withAuth(async (ctx, req, context: { params: Promise<{ templateId: string }> }) => {
  await requireFeature(ctx, "PROJECTS");
  const { templateId } = await context.params;
  const body = (await req.json()) as UpdateTemplateInput;
  const template = await ProjectService.updateFirmTemplate(ctx, templateId, body);
  return NextResponse.json(template);
});

export const DELETE = withAuth(async (ctx, req, context: { params: Promise<{ templateId: string }> }) => {
  await requireFeature(ctx, "PROJECTS");
  const { templateId } = await context.params;
  const result = await ProjectService.deleteTemplate(ctx, templateId);
  return NextResponse.json({ success: true, template: result });
});
