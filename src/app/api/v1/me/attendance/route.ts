import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getMyAttendanceMonth } from "@/services/me-attendance.service";

export const dynamic = "force-dynamic";

/** The caller's own attendance month: ?month=YYYY-MM (default: this month, firm timezone). */
export const GET = withModule("ATTENDANCE", async (ctx, req) => {
  const { searchParams } = new URL(req.url);
  return NextResponse.json(await getMyAttendanceMonth(ctx, { month: searchParams.get("month") }));
});
