import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const POST = withModule("ATTENDANCE", async (ctx, _req) => {
  try {
    const res = await AttendanceService.stopCounting(ctx);
    return NextResponse.json(res);
  } catch (error: any) {
    console.error("Stop counting error:", error);

    let status = 500;
    if (error.code === "UNAUTHORIZED") status = 401;
    else if (error.code === "NOT_CHECKED_IN") status = 409;

    return NextResponse.json(
      { error: error.message || "Internal Server Error" },
      { status }
    );
  }
});
