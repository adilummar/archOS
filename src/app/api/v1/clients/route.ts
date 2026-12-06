import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ProjectService from "@/services/project.service";
import { requireFeature } from "@/services/feature.service";

/** Client picker list (id + names) for Admin / Team Lead. */
export const GET = withAuth(async (ctx) => {
  if (ctx.role !== "admin" && ctx.role !== "team_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  await requireFeature(ctx, "PROJECTS");
  return NextResponse.json(await ProjectService.listClientsForPicker(ctx));
});

export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "PROJECTS");
  const data = await req.json();
  const client = await ProjectService.createClient(ctx, data);
  return NextResponse.json(client, { status: 201 });
});
