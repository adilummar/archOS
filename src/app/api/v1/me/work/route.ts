import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { requireFeature } from "@/services/feature.service";
import { getMyDoneWork } from "@/services/me-work.service";

export const dynamic = "force-dynamic";

/** The caller's own finished tasks. ?from=&to= (YYYY-MM-DD, firm days, at most 366) or ?preset=week|month (default week). */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "TASKS");
  const { searchParams } = new URL(req.url);
  return NextResponse.json(await getMyDoneWork(ctx, { from: searchParams.get("from"), to: searchParams.get("to"), preset: searchParams.get("preset") }));
});
