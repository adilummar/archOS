/**
 * Maps an error thrown by AttendanceService.checkIn to an HTTP response body. Known business errors (explicit statusCode, or a known
 * code) keep their specific message so the UI can show the reason. Anything else is an UNEXPECTED error: it is logged server-side by
 * the caller and answered with a generic message, never the raw text (Prisma / driver errors carry table, column and value details).
 */
export const GENERIC_UNEXPECTED_ERROR = "An unexpected error occurred. Please try again.";

const STATUS_FROM_CODE: Record<string, number> = {
  MISSING_FIELD: 400, VALIDATION_ERROR: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  CONFLICT: 409, ALREADY_CHECKED_IN: 409, SEGMENT_CONFLICT: 409, ON_BREAK: 409, DAILY_SESSION_FINALIZED: 409,
};

export function mapCheckInError(error: any): { status: number; body: { error: string; code?: string } } {
  const explicit = Number(error?.statusCode);
  let status: number | null = null;
  if ([400, 401, 403, 404, 409, 422].includes(explicit)) status = explicit;
  else if (typeof error?.code === "string" && STATUS_FROM_CODE[error.code]) status = STATUS_FROM_CODE[error.code];
  else if (error?.message === "Unauthorized") status = 401;

  if (status === null) return { status: 500, body: { error: GENERIC_UNEXPECTED_ERROR } };
  // `code` lets the UI tell a harmless double-click (ALREADY_CHECKED_IN) from a real failure.
  return { status, body: { error: error.message || "Request error", code: error.code } };
}
