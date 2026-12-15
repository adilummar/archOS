import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";
import { mapCheckInError } from "@/lib/checkin-error";

export const POST = withModule("ATTENDANCE", async (ctx, req) => {
  try {
    const body = await req.json().catch(() => ({}));
    // Only taskId is used: the project is derived from the task server-side and any client projectId is ignored.
    const data = await AttendanceService.checkIn(ctx, { taskId: body?.taskId });
    return NextResponse.json(data);
  } catch (error: any) {
    console.error('Check-in error:', error);
    // Known business errors keep their message; unexpected errors are masked (see lib/checkin-error.ts).
    const { status, body } = mapCheckInError(error);
    return NextResponse.json(body, { status });
  }
});
