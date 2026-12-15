import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { getAuthContext } from "@/services/auth.service";
import { requireFeature } from "@/services/feature.service";

function mapProject(p: any) {
  if (!p) return null;
  const { cleanDescription, plotArea, projectArea, keyConstraints, cancellationReason, cancelledAt, cancelledById } = ProjectService.extractProjectMeta(p.description);
  const activeStaffIds = p.staffMembers
    ?.filter((sm: any) => (sm.status ? sm.status === "active" : true))
    ?.map((sm: any) => sm.userId ?? sm.user?.id) || [];
  const inactiveStaffIds = p.staffMembers
    ?.filter((sm: any) => sm.status === "inactive")
    ?.map((sm: any) => sm.userId ?? sm.user?.id) || [];

  return {
    ...p,
    description: cleanDescription !== undefined ? cleanDescription : ProjectService.briefWhenNoClean(p.description),
    plotArea: p.plotArea || plotArea || undefined,
    projectArea: p.projectArea || projectArea || undefined,
    keyConstraints: p.keyConstraints || keyConstraints || undefined,
    cancellationReason: p.cancellationReason || cancellationReason || undefined,
    cancelledAt: p.cancelledAt || cancelledAt || undefined,
    cancelledById: p.cancelledById || cancelledById || undefined,
    clientName: p.clientName || p.client?.name || "No Client",
    staffIds: activeStaffIds,
    inactiveStaffIds,
    contractorIds: p.contractorIds || [],
    stages: p.stages?.map((s: any) => ({
      ...s,
      clientApprovedAt: s.clientApprovedAt ? new Date(s.clientApprovedAt).toISOString() : undefined,
      startDate: s.startDate ? new Date(s.startDate).toISOString() : undefined,
      plannedEndDate: s.plannedEndDate ? new Date(s.plannedEndDate).toISOString() : undefined,
      actualEndDate: s.actualEndDate ? new Date(s.actualEndDate).toISOString() : undefined,
    })) || [],
    currentStageId: p.currentStageId ?? (p.stages?.find((s: any) => s.status === "in_progress")?.id ?? p.stages?.[0]?.id ?? ""),
    startDate: p.startDate ? new Date(p.startDate).toISOString() : undefined,
    expectedEndDate: p.expectedEndDate ? new Date(p.expectedEndDate).toISOString() : undefined,
    actualEndDate: p.actualEndDate ? new Date(p.actualEndDate).toISOString() : undefined,
    createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : new Date().toISOString(),
  };
}

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const project = await ProjectService.getProject(ctx, params.projectId);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json(mapProject(project));
});

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const data = await req.json();
  const params = await context.params;
  const project = await ProjectService.updateProject(ctx, params.projectId, data);
  return NextResponse.json(mapProject(project));
});

export const DELETE = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  await ProjectService.deleteProject(ctx, params.projectId);
  return NextResponse.json({ success: true });
});
