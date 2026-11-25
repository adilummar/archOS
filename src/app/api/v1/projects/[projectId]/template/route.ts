import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const data = await req.json();
  if (!data.templateId) {
    return NextResponse.json({ error: "Missing templateId" }, { status: 400 });
  }
  const project = await ProjectService.updateProjectTemplate(
    ctx,
    ctx.firmId,
    (await context.params).projectId,
    data.templateId,
    ctx.userId
  );
  return NextResponse.json({ success: true, project });
});
