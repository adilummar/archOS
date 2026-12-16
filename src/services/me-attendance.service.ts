/**
 * GET /api/v1/me/attendance?month=YYYY-MM — the caller's OWN attendance month (Me page, My Attendance tab; docs/ME_TAB_PLAN.md
 * step 5): each day's state from the one shared rule (src/lib/attendance-day.ts), month totals, and the caller's own correction
 * requests for days of that month. Own only (userId = the caller); hours are stored totals plus approved corrections, as on the
 * Attendance page. Any role may read their own month.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { getDateInTimezone, getTimeInTimezone, getTodayInTimezone } from "@/lib/timezone";
import { attendanceMonth, isMonthStr, monthDates, type AttendanceDay, type AttendanceMonthTotals } from "@/lib/attendance-day";
import { loadCalendarTx } from "./leave-policy.service";
import { withEffectiveMinutesTx } from "./attendance-correction.service";
import { httpError } from "./event.service";

export interface MyCorrectionRow {
  id: string;
  date: string;
  type: string;
  status: string;
  /** Firm-time HH:MM the person said they stopped. */
  declaredEnd: string;
  reason: string;
  reviewerName: string | null;
  reviewReason: string | null;
  approvedMinutes: number | null;
  createdAt: string;
}

export interface MyAttendanceMonth {
  month: string;
  today: string;
  joinedOn: string | null;
  days: AttendanceDay[];
  totals: AttendanceMonthTotals;
  corrections: MyCorrectionRow[];
}

const LEAVE_TYPE_NAME: Record<string, string> = { annual: "Annual", casual: "Casual", sick: "Sick", unpaid: "Unpaid", other: "Other" };

export async function getMyAttendanceMonth(ctx: AuthContext, q: { month?: string | null }): Promise<MyAttendanceMonth> {
  return withAuthTx(ctx, async (tx) => {
    const calendar = await loadCalendarTx(tx, ctx.firmId);
    const tz = calendar.timezone || "Asia/Kolkata";
    const today = getTodayInTimezone(tz);
    const month = q.month ?? today.slice(0, 7);
    if (!isMonthStr(month)) throw httpError("Month must be written as YYYY-MM.", 422, "VALIDATION_ERROR");
    const dates = monthDates(month);
    const first = dates[0], last = dates[dates.length - 1];

    const [user, rawSessions, leaves, types, corrections] = await Promise.all([
      tx.user.findFirst({ where: { id: ctx.userId, firmId: ctx.firmId }, select: { joinedAt: true } }),
      tx.attendanceSession.findMany({
        where: { firmId: ctx.firmId, userId: ctx.userId, date: { gte: first, lte: last } },
        select: { id: true, date: true, checkInTime: true, checkOutTime: true, lateStatus: true, lateMinutes: true, totalWorkMinutes: true },
      }),
      tx.leaveRequest.findMany({
        where: { firmId: ctx.firmId, userId: ctx.userId, status: "approved", startDate: { lte: last }, endDate: { gte: first } },
        select: { startDate: true, endDate: true, type: true, halfDay: true },
      }),
      tx.leaveType.findMany({ where: { firmId: ctx.firmId }, select: { code: true, name: true } }),
      tx.attendanceCorrectionRequest.findMany({
        where: { firmId: ctx.firmId, userId: ctx.userId, session: { date: { gte: first, lte: last } } },
        select: {
          id: true, type: true, status: true, declaredEndTime: true, reason: true, reviewReason: true, approvedMinutes: true, createdAt: true,
          session: { select: { date: true } }, reviewer: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);
    const sessions = await withEffectiveMinutesTx(tx, ctx.firmId, rawSessions);
    const typeName = new Map(types.map((t) => [t.code, t.name]));
    const joinedOn = user?.joinedAt ? getDateInTimezone(user.joinedAt, tz) : null;

    const { days, totals } = attendanceMonth({
      month,
      today,
      calendar,
      joinedOn,
      sessions: sessions.map((s) => ({
        date: s.date,
        checkIn: getTimeInTimezone(s.checkInTime, tz).formatted,
        checkOut: s.checkOutTime ? getTimeInTimezone(s.checkOutTime, tz).formatted : null,
        lateStatus: s.lateStatus,
        lateMinutes: s.lateMinutes,
        effectiveWorkMinutes: s.effectiveWorkMinutes,
      })),
      leaves: leaves.map((l) => ({ startDate: l.startDate, endDate: l.endDate, halfDay: l.halfDay, type: typeName.get(l.type) ?? LEAVE_TYPE_NAME[l.type] ?? l.type })),
    });

    return {
      month,
      today,
      joinedOn,
      days,
      totals,
      corrections: corrections.map((c) => ({
        id: c.id,
        date: c.session.date,
        type: c.type,
        status: c.status,
        declaredEnd: getTimeInTimezone(c.declaredEndTime, tz).formatted,
        reason: c.reason,
        reviewerName: c.reviewer?.name ?? null,
        reviewReason: c.reviewReason,
        approvedMinutes: c.approvedMinutes,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  });
}
