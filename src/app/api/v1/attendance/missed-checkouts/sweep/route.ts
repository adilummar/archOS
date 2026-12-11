import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const dynamic = "force-dynamic";

/**
 * POST: permanently flags the firm's unclosed prior-day attendance sessions (perf audit C5.3).
 * Idempotent; safe to call from several clients at once. Admin / team lead only (same as reading the list).
 * Returns how many sessions, work intervals and task segments were changed.
 */
export const POST = withModule("ATTENDANCE", async (ctx) => {
  try {
    const result = await AttendanceService.sweepMissedCheckouts(ctx);
    return NextResponse.json(result);
  } catch (e) {
    const error = e as { code?: string; message?: string };
    let status = 500;
    if (error.code === "FORBIDDEN") status = 403;
    else if (error.code === "UNAUTHORIZED" || error.message === "Unauthorized") status = 401;
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status });
  }
});
