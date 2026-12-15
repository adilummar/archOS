import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ClientRevisionService from "@/services/client-revision.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/**
 * scope=queue   Admin / Team Lead queue (needs assignment, with staff, awaiting review, returned, recently closed)
 * scope=mine    the caller's own revisions (staff portal)
 * scope=overlay light list of OPEN revisions the caller may see (badges on lists / timeline / overview)
 */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "TASKS");
  const scope = new URL(req.url).searchParams.get("scope") ?? "queue";
  if (scope === "mine") return NextResponse.json(await ClientRevisionService.getMyClientRevisions(ctx));
  if (scope === "overlay") return NextResponse.json(await ClientRevisionService.getClientRevisionOverlay(ctx));
  if (scope === "queue") return NextResponse.json(await ClientRevisionService.getClientRevisionQueue(ctx));
  return NextResponse.json({ error: "Unknown scope" }, { status: 400 });
});
