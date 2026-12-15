import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as Corrections from "@/services/attendance-correction.service";

export const dynamic = "force-dynamic";

/** GET: review queue (Admin firm-wide; Team Lead only staff of projects they lead). ?status=pending|approved|rejected|withdrawn|all */
export const GET = withModule("ATTENDANCE", async (ctx, req) => {
  const status = new URL(req.url).searchParams.get("status") || "pending";
  return NextResponse.json(await Corrections.listReviewQueue(ctx, { status }));
});
