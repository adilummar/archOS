import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as TaskService from "@/services/task.service";

export const dynamic = "force-dynamic";

/** Tasks awaiting a review decision that the caller may decide (admin: firm-wide, team lead: own projects). */
export const GET = withAuth(async (ctx) => {
  return NextResponse.json(await TaskService.getReviewQueue(ctx));
});
