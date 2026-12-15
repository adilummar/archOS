import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as Corrections from "@/services/attendance-correction.service";

export const dynamic = "force-dynamic";

/** GET: the caller's own correction requests (every status). */
export const GET = withModule("ATTENDANCE", async (ctx) => {
  return NextResponse.json(await Corrections.listMyCorrections(ctx));
});

/** POST: file a missed-checkout / accidental-checkout correction for the caller's own attendance day. */
export const POST = withModule("ATTENDANCE", async (ctx, req) => {
  const body = await req.json().catch(() => ({}));
  const created = await Corrections.submitCorrection(ctx, { sessionId: body.sessionId, declaredEndTime: body.declaredEndTime, reason: body.reason });
  return NextResponse.json(created, { status: 201 });
});
