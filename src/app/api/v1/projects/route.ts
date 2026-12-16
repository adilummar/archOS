import { NextResponse } from "next/server";
import { currentStageIdOf } from "@/lib/current-stage";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { getAuthContext } from "@/services/auth.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "PROJECTS");
  const url = new URL(req.url);
  const firmId = ctx.firmId; // never taken from the address
  const projects = await ProjectService.getProjects(ctx, firmId);
  const mappedProjects = projects.map((p: any) => {
    const { cleanDescription, plotArea, projectArea, keyConstraints, cancellationReason, cancelledAt, cancelledById } = ProjectService.extractProjectMeta(p.description);
    return {
      ...p,
      description: cleanDescription !== undefined ? cleanDescription : ProjectService.briefWhenNoClean(p.description),
      plotArea: p.plotArea || plotArea || undefined,
      projectArea: p.projectArea || projectArea || undefined,
      keyConstraints: p.keyConstraints || keyConstraints || undefined,
      cancellationReason: p.cancellationReason || cancellationReason || undefined,
      cancelledAt: p.cancelledAt || cancelledAt || undefined,
      cancelledById: p.cancelledById || cancelledById || undefined,
      staffIds: p.staffMembers
        ?.filter((sm: any) => (sm.status ? sm.status === "active" : true))
        ?.map((sm: any) => sm.userId) || [],
      inactiveStaffIds: p.staffMembers
        ?.filter((sm: any) => sm.status === "inactive")
        ?.map((sm: any) => sm.userId) || [],
    contractorIds: [],
    stages: p.stages?.map((s: any) => ({
      ...s,
      clientApprovedAt: s.clientApprovedAt ? new Date(s.clientApprovedAt).toISOString() : undefined,
      startDate: s.startDate ? new Date(s.startDate).toISOString() : undefined,
      plannedEndDate: s.plannedEndDate ? new Date(s.plannedEndDate).toISOString() : undefined,
      actualEndDate: s.actualEndDate ? new Date(s.actualEndDate).toISOString() : undefined,
    })) || [],
    currentStageId: currentStageIdOf(p.stages),
    startDate: p.startDate ? new Date(p.startDate).toISOString() : null, // no start date reads "Not set", not today (ROLE-06)
    expectedEndDate: p.expectedEndDate ? new Date(p.expectedEndDate).toISOString() : undefined,
    actualEndDate: p.actualEndDate ? new Date(p.actualEndDate).toISOString() : undefined,
    createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : new Date().toISOString(),
    };
  });
  return NextResponse.json(mappedProjects);
});

export const POST = withAuth(async (ctx, req) => {
  // Role check FIRST (before feature / payload validation) so a Staff request always gets 403, never a validation 400.
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    return NextResponse.json({ error: "Forbidden: Only Admin and Team Lead can create projects" }, { status: 403 });
  }
  await requireFeature(ctx, "PROJECTS");
  const data = await req.json();
  if (!data.categoryId) {
    return NextResponse.json({ error: "Project category is required" }, { status: 400 });
  }
  // Every project must be created from a template; this route is an alias of /projects/instantiate.
  if (typeof data.templateId !== "string" || !data.templateId.trim()) {
    return NextResponse.json({ error: "Project template is required" }, { status: 400 });
  }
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
