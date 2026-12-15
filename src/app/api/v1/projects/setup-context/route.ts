import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

/** New project form context: next project code (preview), live-project counts per person, and the caller's draft. */
export const GET = withAuth(async (ctx) => {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    return NextResponse.json({ error: "Forbidden: Only Admin and Team Lead can create projects" }, { status: 403 });
  }
  await requireFeature(ctx, "PROJECTS");
  return NextResponse.json(await ProjectService.getProjectSetupContext(ctx));
});
