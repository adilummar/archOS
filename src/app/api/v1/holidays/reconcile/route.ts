import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as HolidayService from "@/services/holiday.service";

export const dynamic = "force-dynamic";

/**
 * GET: Returns a reconciliation preview showing all active/open tasks that land on non-working days
 * and how their deadlines will be moved to the next valid working day.
 */
export const GET = withAuth(async (ctx) => {
  const preview = await HolidayService.previewDeadlineReconciliation(ctx);
  return NextResponse.json(preview);
});

/**
 * POST: Commits the reconciliation, shifting affected deadlines to the next valid working day.
 */
export const POST = withAuth(async (ctx) => {
  const result = await HolidayService.reconcileDeadlines(ctx);
  return NextResponse.json(result);
});
