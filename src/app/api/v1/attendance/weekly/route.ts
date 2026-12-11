import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const dynamic = "force-dynamic";

export const GET = withModule("ATTENDANCE", async (ctx) => {
  const data = await AttendanceService.getWeeklyAttendance(ctx);
  return NextResponse.json(data);
});
