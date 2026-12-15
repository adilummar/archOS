import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { createClient } from "@/services/client.service";
import { requireFeature } from "@/services/feature.service";

/** Client picker list (id + names) for Admin / Team Lead. */
export const GET = withAuth(async (ctx) => {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  await requireFeature(ctx, "PROJECTS");
  return NextResponse.json(await ProjectService.listClientsForPicker(ctx));
});

/** "New client" in the project forms (Admin). The full directory is /api/v1/clients/directory. */
export const POST = withAuth(async (ctx, req) => {
  if (ctx.role !== "admin") return NextResponse.json({ error: "Forbidden: only an Admin can add a client here" }, { status: 403 });
  await requireFeature(ctx, "PROJECTS");
  return NextResponse.json(await createClient(ctx, await req.json()), { status: 201 });
});
