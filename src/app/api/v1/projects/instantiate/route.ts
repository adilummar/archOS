import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { getAuthContext } from "@/services/auth.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req) => {
  // Role check FIRST (before feature / payload validation) so a Staff request always gets 403, never a validation 400.
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    return NextResponse.json({ error: "Forbidden: Only Admin and Team Lead can create projects" }, { status: 403 });
  }
  await requireFeature(ctx, "PROJECTS");
  const data = await req.json();
  const project = await ProjectService.instantiateProjectFromTemplate(ctx, data);
  const { cleanDescription, plotArea, projectArea, keyConstraints, cancellationReason, cancelledAt, cancelledById } =
    ProjectService.extractProjectMeta(project.description);
  return NextResponse.json(
    {
      ...project,
      description: cleanDescription !== undefined ? cleanDescription : ProjectService.briefWhenNoClean(project.description),
      plotArea: (project as any).plotArea || plotArea || undefined,
      projectArea: (project as any).projectArea || projectArea || undefined,
      keyConstraints: (project as any).keyConstraints || keyConstraints || undefined,
      cancellationReason: (project as any).cancellationReason || cancellationReason || undefined,
      cancelledAt: (project as any).cancelledAt || cancelledAt || undefined,
      cancelledById: (project as any).cancelledById || cancelledById || undefined,
    },
    { status: 201 }
  );
});
