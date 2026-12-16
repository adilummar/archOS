import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as LeaveService from "@/services/leave.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

/** The request form's live check: days the request takes and what is left after it. Saves nothing. */
export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "STAFF");
  return NextResponse.json(await LeaveService.previewLeaveRequest(ctx, await req.json()));
});
