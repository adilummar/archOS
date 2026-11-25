import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ClientRevisionService from "@/services/client-revision.service";
import { requireFeature } from "@/services/feature.service";

export const POST = withAuth(async (ctx, req, context: { params: Promise<{ revisionId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { revisionId } = await context.params;
  const body = await req.json();
  return NextResponse.json(await ClientRevisionService.assignClientRevision(ctx, revisionId, body?.assigneeId));
});
