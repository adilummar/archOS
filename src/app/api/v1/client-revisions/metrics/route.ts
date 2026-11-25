import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as ClientRevisionService from "@/services/client-revision.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** Client-revision metrics (separate from the pre-completion rework metrics). Admin / Team Lead scope. */
export const GET = withAuth(async (ctx) => {
  await requireFeature(ctx, "TASKS");
  return NextResponse.json(await ClientRevisionService.getClientRevisionMetrics(ctx));
});
