import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ClientRevisionService from "@/services/client-revision.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** All post-completion client revisions of a task (role-scoped) + split original/revision work time. */
export const GET = withAuth(async (ctx, _req, context: { params: Promise<{ taskId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  return NextResponse.json(await ClientRevisionService.getTaskClientRevisions(ctx, taskId));
});

/** Record a client's revision request against a COMPLETED task. Admin / the project's Team Lead only (enforced in the service). */
export const POST = withAuth(async (ctx, req, context: { params: Promise<{ taskId: string }> }) => {
  await requireFeature(ctx, "TASKS");
  const { taskId } = await context.params;
  const body = await req.json();
  const created = await ClientRevisionService.createClientRevision(ctx, taskId, body ?? {});
  return NextResponse.json(created, { status: 201 });
});
