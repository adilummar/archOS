import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const POST = withModule("ATTENDANCE", async (ctx, req) => {
  try {
    const { sessionId, replacementTaskId, replacementProjectId } = await req.json();
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
    }
    const res = await AttendanceService.endBreak(ctx, sessionId, {
      replacementTaskId,
      replacementProjectId
    });
    return NextResponse.json(res);
  } catch (error: any) {
    let status = 500;
    if (error.code === 'MISSING_FIELD') status = 400;
    else if (error.code === 'UNAUTHORIZED' || error.message === 'Unauthorized') status = 401;
    else if (error.code === 'FORBIDDEN') status = 403;
    else if (error.code === 'NOT_FOUND') status = 404;
    else if (error.code === 'CONFLICT') status = 409;
    else if (error.code === 'TASK_NO_LONGER_ELIGIBLE') status = 409;

    return NextResponse.json(
      { error: error.message || 'Internal Server Error', code: error.code },
      { status }
    );
  }
});
