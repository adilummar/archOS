import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const projectId = (await context.params).projectId;
  const body = await req.json();

  if (!body.templateName || typeof body.templateName !== "string" || !body.templateName.trim()) {
    return NextResponse.json({ error: "templateName is required" }, { status: 400 });
  }

  const template = await ProjectService.saveProjectAsTemplate(ctx, projectId, {
    templateName: body.templateName,
    description: body.description,
    feeStructure: body.feeStructure,
    defaultFileRequestWindowDays: body.defaultFileRequestWindowDays,
    isDefault: body.isDefault,
  });

  return NextResponse.json(template, { status: 201 });
});
