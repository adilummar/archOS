import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const GET = withModule("ATTENDANCE", async (ctx, req) => {
  try {
    const view = new URL(req.url).searchParams.get("view") === "list" ? "list" : undefined;
    const data = await AttendanceService.getMissedCheckouts(ctx, { view });
    return NextResponse.json(data);
  } catch (error: any) {
    let status = 500;
    if (error.code === 'FORBIDDEN') status = 403;
    else if (error.code === 'UNAUTHORIZED' || error.message === 'Unauthorized') status = 401;

    return NextResponse.json(
      { error: error.message || 'Internal Server Error' },
      { status }
    );
  }
});

export const POST = withModule("ATTENDANCE", async (ctx, req) => {
  try {
    const body = await req.json();
    const data = await AttendanceService.resolveMissedCheckout(ctx, body);
    return NextResponse.json(data);
  } catch (error: any) {
    let status = 500;
    if (error.code === 'MISSING_FIELD' || error.code === 'CONFIG_UNAVAILABLE' || error.code === 'TIMEZONE_CALCULATION_FAILED') status = 400;
    else if (error.code === 'UNAUTHORIZED' || error.message === 'Unauthorized') status = 401;
    else if (error.code === 'FORBIDDEN') status = 403;
    else if (error.code === 'NOT_FOUND') status = 404;
    else if (error.code === 'CONFLICT') status = 409;

    return NextResponse.json(
      { error: error.message || 'Internal Server Error' },
      { status }
    );
  }
});
