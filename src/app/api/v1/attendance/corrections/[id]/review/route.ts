import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as Corrections from "@/services/attendance-correction.service";

export const dynamic = "force-dynamic";

export const POST = withModule("ATTENDANCE", async (ctx, req, context: any) => {
  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  return NextResponse.json(await Corrections.reviewCorrection(ctx, id, { decision: body.decision, reviewReason: body.reviewReason }));
});
