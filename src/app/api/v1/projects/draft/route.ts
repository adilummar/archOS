import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

const forbidden = () =>
  NextResponse.json({ error: "Forbidden: Only Admin and Team Lead can create projects" }, { status: 403 });

/** Save (replace) the caller's New project draft. Body: { data: <form state> }. */
export const PUT = withAuth(async (ctx, req) => {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") return forbidden();
  await requireFeature(ctx, "PROJECTS");
  const body = await req.json().catch(() => null);
  return NextResponse.json(await ProjectService.saveProjectDraft(ctx, body?.data));
});

/** Discard the caller's New project draft. */
export const DELETE = withAuth(async (ctx) => {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") return forbidden();
  await requireFeature(ctx, "PROJECTS");
  return NextResponse.json(await ProjectService.deleteProjectDraft(ctx));
});
