import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as AttendanceService from "@/services/attendance.service";

export const POST = withAuth(async (ctx, req) => {
  try {
    const body = await req.json().catch(() => ({}));
    // Only taskId is used: the project is derived from the task server-side and any client projectId is ignored.
    const data = await AttendanceService.checkIn(ctx, { taskId: body?.taskId });
    return NextResponse.json(data);
  } catch (error: any) {
    console.error('Check-in error:', error);

    // Map business error codes to HTTP statuses. Coordinator errors (task validation, stale session, break/checkout guard)
    // carry an explicit statusCode; the attendance errors carry a code.
    let status = 500;
    const explicit = Number(error.statusCode);
    if ([400, 401, 403, 404, 409, 422].includes(explicit)) status = explicit;
    else if (error.code === 'MISSING_FIELD' || error.code === 'VALIDATION_ERROR') status = 400;
    else if (error.code === 'UNAUTHORIZED' || error.message === 'Unauthorized') status = 401;
    else if (error.code === 'FORBIDDEN') status = 403;
    else if (error.code === 'NOT_FOUND') status = 404;
    else if (['CONFLICT', 'ALREADY_CHECKED_IN', 'SEGMENT_CONFLICT', 'ON_BREAK', 'DAILY_SESSION_FINALIZED'].includes(error.code)) status = 409;

    return NextResponse.json(
      // `code` lets the UI tell a harmless double-click (ALREADY_CHECKED_IN) from a real failure.
      { error: error.message || 'Internal Server Error', code: error.code },
      { status }
    );
  }
});
