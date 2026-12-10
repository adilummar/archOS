import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx) => {
  const data = await AttendanceService.getWeeklyAttendance(ctx);
  return NextResponse.json(data);
});
