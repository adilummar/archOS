import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const body = await req.json();
  if (!body.userId) {
    return NextResponse.json({ error: "userId is required" }, { status: 400 });
  }
  const result = await ProjectService.addStaffToProject(ctx, params.projectId, body.userId);
  return NextResponse.json(result, { status: 201 });
});
