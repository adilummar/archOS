import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const POST = withModule("ATTENDANCE", async (ctx, req) => {
  const { sessionId, type } = await req.json();
  const data = await AttendanceService.startBreak(ctx, sessionId);
  return NextResponse.json(data);
});
