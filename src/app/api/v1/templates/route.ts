import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";
import type { CreateTemplateInput } from "@/lib/project-template";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx) => {
  await requireFeature(ctx, "PROJECTS");
  const templates = await ProjectService.getTemplatesByFirm(ctx);
  return NextResponse.json(templates);
});

export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "PROJECTS");
  const body = (await req.json()) as CreateTemplateInput;
  const template = await ProjectService.createTemplate(ctx, body);
  return NextResponse.json(template, { status: 201 });
});
