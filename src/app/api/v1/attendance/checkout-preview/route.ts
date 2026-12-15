import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const GET = withModule("ATTENDANCE", async (ctx, req) => {
  try {
    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get('sessionId');
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
    }
    const data = await AttendanceService.getCheckoutPreview(ctx, sessionId);
    return NextResponse.json(data);
  } catch (error: any) {
    let status = 500;
    if (error.code === 'MISSING_FIELD') status = 400;
    else if (error.code === 'UNAUTHORIZED' || error.message === 'Unauthorized') status = 401;
    else if (error.code === 'FORBIDDEN') status = 403;
    else if (error.code === 'NOT_FOUND') status = 404;

    return NextResponse.json(
      { error: error.message || 'Internal Server Error' },
      { status }
    );
  }
});
