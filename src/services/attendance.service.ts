import { getSession } from "@/lib/session";
import { leadProjectScope } from "@/lib/lead-scope";
import { AuthContext } from "./auth.service";
import { prisma } from "@/lib/db";
import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import { getTodayInTimezone, localTimeToUtc } from "@/lib/timezone";
import { closeUserWorkSessionsTx, beginTaskWorkSessionTx, lockUsersForWorkTx } from "@/lib/work-session-coordinator";
import { withEffectiveMinutesTx } from "./attendance-correction.service";
import { leaveVisibleUserIdsTx } from "./leave.service";
import { weekStartMonday } from "@/lib/my-work";
import { computeLateness, type LatenessResult } from "@/lib/lateness";

function minutesBetween(start: Date, end: Date) {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

async function getFirmTimezone(tx: any, firmId: string): Promise<string> {
  const firm = await tx.firm.findUnique({
    where: { id: firmId },
    select: { timezone: true }
  });
  return firm?.timezone || "Asia/Kolkata";
}

/**
 * Decides lateness for the FIRST check-in of a firm-local day (stored on the AttendanceSession, never recomputed).
 * Returns null for firms WITHOUT the Attendance feature: they keep the old behaviour (no lateness recorded, and their
 * No-Attendance declaration flow is untouched).
 */
async function computeCheckInLatenessTx(tx: AuthTx, ctx: AuthContext, checkIn: Date, localDate: string): Promise<LatenessResult | null> {
  const firm = await tx.firm.findUnique({
    where: { id: ctx.firmId },
    select: {
      enabledFeatures: true, timezone: true, officeStartTime: true, lateGraceMinutes: true,
      workweekDays: true, saturdayPolicy: true,
    },
  });
  if (!firm || !(firm.enabledFeatures ?? []).includes("ATTENDANCE")) return null;

  const [holidays, leave] = await Promise.all([
    tx.firmHoliday.findMany({ where: { firmId: ctx.firmId }, select: { date: true, name: true, isRecurring: true } }),
    tx.leaveRequest.findFirst({
      where: { firmId: ctx.firmId, userId: ctx.userId, status: "approved", startDate: { lte: localDate }, endDate: { gte: localDate } },
      select: { id: true },
    }),
  ]);

  return computeLateness({
    checkIn,
    localDate,
    timeZone: firm.timezone || "Asia/Kolkata",
    officeStartTime: firm.officeStartTime || "09:15",
    graceMinutes: firm.lateGraceMinutes ?? 0,
    calendar: {
      workweekDays: firm.workweekDays?.length ? firm.workweekDays : [1, 2, 3, 4, 5],
      saturdayPolicy: firm.saturdayPolicy || "all_off",
      timezone: firm.timezone || "Asia/Kolkata",
      holidays: holidays.map((h: any) => ({ date: h.date, name: h.name, isRecurring: Boolean(h.isRecurring) })),
    },
    hasApprovedLeave: Boolean(leave),
  });
}

/**
 * Resolves the real PostgreSQL user ID.
 */
async function resolveUserId(userId: string, email?: string): Promise<string | null> {
  const byId = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true }
  });
  if (byId) return byId.id;

  if (email) {
    const byEmail = await prisma.user.findUnique({
      where: { email },
      select: { id: true }
    });
    if (byEmail) return byEmail.id;
  }
  return null;
}

// ── GET today's session for a user ───────────────────────────────────────────
export async function getTodaySession(ctx: AuthContext, userId: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" });
    const realUserId = ctx.userId;
    const tz = await getFirmTimezone(tx, ctx.firmId);
    const today = getTodayInTimezone(tz);

    return tx.attendanceSession.findUnique({
      where: {
        firmId_userId_date: {
          firmId: ctx.firmId,
          userId: realUserId,
          date: today
        }
      },
      include: {
        workIntervals: {
          orderBy: { intervalIndex: "asc" }
        },
        taskSegments: {
          orderBy: { startTime: "asc" }
        },
        breakRecords: {
          orderBy: { startTime: "asc" }
        }
      }
    });
  });
}

// ── CHECK IN / RESUME WORK INTERVAL ──────────────────────────────────────────
export async function checkIn(ctx: AuthContext, data?: {
  /** Ignored: the project is derived from the task. Kept so older clients that still send it do not break. */
  projectId?: string;
  /** Optional task to start in the same transaction (must be assigned to the caller and startable). */
  taskId?: string;
}) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });
    const currentUser = await tx.user.findUnique({
      where: { id: ctx.userId },
      select: { id: true, firmId: true, role: true, status: true }
    });
    if (!currentUser || currentUser.firmId !== ctx.firmId) {
      throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });
    }

    // Serialise ALL work-session / attendance mutations of this user for the rest of the transaction (same L0 lock the
    // coordinator uses). A double-click or two tabs queue here; the loser then sees the session the winner created and
    // gets 409 ALREADY_CHECKED_IN instead of a unique-constraint 500.
    await lockUsersForWorkTx(tx, [ctx.userId]);

    // Check-in may start ONE task in the same transaction (reverses the old D5 "workday only" rule, by owner decision).
    // Only taskId is honoured: the project is DERIVED from the task and any client-sent projectId is ignored.
    // The task is validated by the coordinator (same firm, assigned to the caller, not archived, startable status,
    // project not cancelled); any failure rolls back the whole check-in. Without a taskId, check-in starts the workday only.
    const rawTaskId = data?.taskId as unknown;
    if (rawTaskId !== undefined && rawTaskId !== null && (typeof rawTaskId !== 'string' || !rawTaskId.trim())) {
      throw Object.assign(new Error('taskId must be a non-empty string'), { code: 'VALIDATION_ERROR', statusCode: 422 });
    }
    const requestedTaskId: string | null = typeof rawTaskId === 'string' ? rawTaskId.trim() : null;
    const validProjectId: string | null = null; // set from the started task below, never from the payload
    const validTaskId: string | null = null;

    const tz = await getFirmTimezone(tx, ctx.firmId);
    const today = getTodayInTimezone(tz);
    const now = new Date();

    // Identify stale open sessions from prior days (date < today)
    // Flag them non-destructively so employee is NOT blocked from checking in today
    const stalePriorSessions = await tx.attendanceSession.findMany({
      where: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        date: { lt: today },
        status: { in: ['working', 'on_break', 'idle'] }
      }
    });

    for (const stale of stalePriorSessions) {
      await tx.attendanceSession.update({
        where: { id: stale.id },
        data: {
          status: 'missed_checkout',
          isFlagged: true,
          flaggedReason: 'MISSED_CHECKOUT_SUBSEQUENT_DAY_CHECKIN'
        }
      });
      await tx.attendanceWorkInterval.updateMany({
        where: { sessionId: stale.id, status: 'active' },
        data: { status: 'abandoned' }
      });
      await tx.taskTimeSegment.updateMany({
        where: { sessionId: stale.id, status: 'active' },
        data: { status: 'completed' }
      });
    }

    // Check for active session on today's date
    const activeSessionToday = await tx.attendanceSession.findFirst({
      where: { firmId: ctx.firmId, userId: ctx.userId, date: today, status: { in: ['working', 'on_break'] } }
    });
    if (activeSessionToday) {
      if (activeSessionToday.status === 'on_break') {
        throw Object.assign(new Error('Cannot check in while on break. Resume work first.'), { code: 'ON_BREAK' });
      }
      throw Object.assign(new Error('Staff already has an active attendance session'), { code: 'ALREADY_CHECKED_IN' });
    }

    // Check if a session already exists for today (e.g. Interim Departure / Same-Day Return / Finalized)
    const existingSessionToday = await tx.attendanceSession.findUnique({
      where: {
        firmId_userId_date: {
          firmId: ctx.firmId,
          userId: ctx.userId,
          date: today
        }
      },
      include: {
        workIntervals: { orderBy: { intervalIndex: "desc" } }
      }
    });

    let session;
    let nextIntervalIndex = 1;

    if (existingSessionToday) {
      if (existingSessionToday.status === 'checked_out') {
        throw Object.assign(
          new Error('Daily attendance has already been finalized for today. Finalized sessions cannot be reopened.'),
          { code: 'DAILY_SESSION_FINALIZED' }
        );
      }
      if (existingSessionToday.status === 'working') {
        throw Object.assign(new Error('Staff already has an active attendance session'), { code: 'ALREADY_CHECKED_IN' });
      }
      if (existingSessionToday.status === 'on_break') {
        throw Object.assign(new Error('Cannot check in while on break. Resume work first.'), { code: 'ON_BREAK' });
      }

      // Re-opening existing open daily session from interim departure (idle) for same-day return
      nextIntervalIndex = (existingSessionToday.workIntervals[0]?.intervalIndex ?? 0) + 1;

      session = await tx.attendanceSession.update({
        where: { id: existingSessionToday.id },
        data: {
          status: 'working',
          checkOutTime: null,
          currentProjectId: validProjectId,
          currentTaskId: validTaskId
        }
      });
    } else {
      // Create first daily session. Lateness is decided ONCE here (first check-in of the day) and stored with a snapshot
      // of the start time / grace used; same-day returns (interim departure) never touch it.
      const lateness = await computeCheckInLatenessTx(tx, ctx, now, today);
      try {
        session = await tx.attendanceSession.create({
          data: {
            userId: ctx.userId,
            firmId: ctx.firmId,
            date: today,
            status: 'working',
            currentProjectId: validProjectId,
            currentTaskId: validTaskId,
            checkInTime: now,
            ...(lateness ?? {})
          }
        });
      } catch (err: any) {
        // Another writer created today's row outside the work lock: report it as the normal double check-in.
        if (err?.code === 'P2002') {
          throw Object.assign(new Error('Staff already has an active attendance session'), { code: 'ALREADY_CHECKED_IN' });
        }
        throw err;
      }
    }

    // Atomically create new AttendanceWorkInterval
    const workInterval = await tx.attendanceWorkInterval.create({
      data: {
        sessionId: session.id,
        intervalIndex: nextIntervalIndex,
        checkInTime: now,
        status: 'active'
      }
    });

    // Start the chosen task in THIS transaction through the same coordinator as the "Start task" action, so there is still
    // exactly one open task session per person and the project/task timers count from this moment.
    let startedTask: { taskId: string; taskTitle: string; projectId: string; projectName: string | null; workSessionId: string; startedAt: Date } | null = null;
    if (requestedTaskId) {
      const started = await beginTaskWorkSessionTx(tx, ctx, requestedTaskId, { autoSwitch: true, forcedEvent: 'checkin', now });
      const t: any = started.task;
      if (!started.sessionId) throw Object.assign(new Error('Task session could not be opened'), { code: 'CONFLICT' });
      const ws = await tx.taskWorkSession.findUnique({ where: { id: started.sessionId }, select: { startedAt: true } });
      const stamp = ws?.startedAt ?? now;
      const project = await tx.project.findUnique({ where: { id: t.projectId }, select: { name: true } });

      // Same attendance-side bookkeeping as switchTask: the segment keeps the per-day task breakdown consistent.
      await tx.taskTimeSegment.create({
        data: { sessionId: session.id, workIntervalId: workInterval.id, projectId: t.projectId, taskId: t.id, startTime: stamp, status: 'active' }
      });
      await tx.attendanceSession.update({ where: { id: session.id }, data: { currentProjectId: t.projectId, currentTaskId: t.id } });
      startedTask = { taskId: t.id, taskTitle: t.title, projectId: t.projectId, projectName: project?.name ?? null, workSessionId: started.sessionId, startedAt: stamp };
    }

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: startedTask?.projectId ?? validProjectId,
        entity: 'attendance',
        entityId: session.id,
        action: existingSessionToday ? 'same_day_return' : 'checked_in',
        description: existingSessionToday
          ? `Returned to work (Shift #${nextIntervalIndex})`
          : 'Checked into studio',
        metadata: {
          ...(startedTask ? { taskId: startedTask.taskId, projectId: startedTask.projectId, workSessionId: startedTask.workSessionId } : { withoutTask: true }),
          ...(existingSessionToday ? {} : { lateStatus: (session as any).lateStatus ?? null, lateMinutes: (session as any).lateMinutes ?? null }),
        }
      }
    });

    const result = await tx.attendanceSession.findUnique({
      where: { id: session.id },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      }
    });
    return result ? { ...result, startedTask } : result;
  });
}

// ── SWITCH TASK ──────────────────────────────────────────────────────────────
export async function switchTask(ctx: AuthContext, data: {
  projectId: string;
  taskId: string;
}) {
  if (!data.projectId) throw Object.assign(new Error('projectId is required'), { code: 'MISSING_FIELD' });
  if (!data.taskId) throw Object.assign(new Error('taskId is required'), { code: 'MISSING_FIELD' });

  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });

    const session = await tx.attendanceSession.findFirst({
      where: { firmId: ctx.firmId, userId: ctx.userId, status: { in: ['working', 'on_break'] } },
      include: {
        workIntervals: { where: { status: 'active' }, take: 1 },
        taskSegments: { where: { status: 'active' }, take: 1 }
      }
    });

    if (!session) {
      throw Object.assign(new Error('Staff must be checked in before switching tasks'), { code: 'NOT_CHECKED_IN' });
    }
    if (session.status === 'on_break') {
      throw Object.assign(new Error('Cannot switch tasks while on break. Resume work first.'), { code: 'ON_BREAK' });
    }

    const activeInterval = session.workIntervals[0];
    if (!activeInterval) {
      throw Object.assign(new Error('No active work interval found'), { code: 'NO_ACTIVE_INTERVAL' });
    }

    if (session.currentTaskId === data.taskId && session.currentProjectId === data.projectId) {
      throw Object.assign(new Error('Task is already actively being worked on'), { code: 'ALREADY_ACTIVE' });
    }

    // Validate Target Project
    const project = await tx.project.findFirst({
      where: { id: data.projectId, firmId: ctx.firmId }
    });
    if (!project) throw Object.assign(new Error('Project not found or not accessible'), { code: 'NOT_FOUND' });

    // Staff need an ACTIVE membership of the project, except for a task that is still assigned to them (checked below):
    // someone taken off a project keeps working on the tasks that remain theirs.
    let activeMember = true;
    if (ctx.role === 'staff') {
      const membership = await tx.projectStaff.findFirst({
        where: { projectId: data.projectId, userId: ctx.userId, status: 'active' }
      });
      activeMember = !!membership;
    }

    // Validate Target Task
    const targetTask = await tx.task.findFirst({
      where: { id: data.taskId, firmId: ctx.firmId, projectId: data.projectId, isArchived: false }
    });
    if (!targetTask) throw Object.assign(new Error('Task not found in this project'), { code: 'NOT_FOUND' });

    if (!activeMember && targetTask.assigneeId !== ctx.userId) {
      throw Object.assign(new Error('You are not a member of this project'), { code: 'FORBIDDEN' });
    }
    if (targetTask.assigneeId !== ctx.userId) {
      throw Object.assign(new Error('This task is not assigned to you'), { code: 'FORBIDDEN' });
    }

    const STARTABLE_STATES = ['todo', 'assigned', 'active', 'in_progress', 'revision_requested'];
    if (!STARTABLE_STATES.includes(targetTask.status)) {
      throw Object.assign(new Error('Task cannot be started from state: ' + targetTask.status), { code: 'CONFLICT' });
    }

    const now = new Date();

    // Close currently open active TaskTimeSegment
    const currentSegment = session.taskSegments[0];
    if (currentSegment) {
      await tx.taskTimeSegment.update({
        where: { id: currentSegment.id },
        data: {
          endTime: now,
          durationMinutes: minutesBetween(new Date(currentSegment.startTime), now),
          status: 'completed'
        }
      });
    }

    // Atomically switch TaskWorkSession (closes previous session on Task A and opens session on Task B)
    await beginTaskWorkSessionTx(tx, ctx, data.taskId, { autoSwitch: true, forcedEvent: 'switch', now });

    // Open new TaskTimeSegment in current interval
    await tx.taskTimeSegment.create({
      data: {
        sessionId: session.id,
        workIntervalId: activeInterval.id,
        projectId: data.projectId,
        taskId: data.taskId,
        startTime: now,
        status: 'active'
      }
    });

    await tx.attendanceSession.update({
      where: { id: session.id },
      data: {
        currentProjectId: data.projectId,
        currentTaskId: data.taskId,
        status: 'working'
      }
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        projectId: data.projectId,
        entity: 'attendance',
        entityId: session.id,
        action: 'switched_task',
        description: 'Switched active task'
      }
    });

    return tx.attendanceSession.findUnique({
      where: { id: session.id },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      }
    });
  });
}

// ── TAKE A BREAK ─────────────────────────────────────────────────────────────
export async function startBreak(ctx: AuthContext, sessionId: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });

    // Lock session row
    const [session] = await tx.$queryRaw<any[]>`
      SELECT * FROM "AttendanceSession" WHERE id = ${sessionId} FOR UPDATE;
    `;
    if (!session) throw Object.assign(new Error('Session not found'), { code: 'NOT_FOUND' });
    if (session.userId !== ctx.userId || session.firmId !== ctx.firmId) {
      throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });
    }
    if (session.status !== 'working') {
      throw Object.assign(new Error('Can only start a break while working'), { code: 'CONFLICT' });
    }

    const activeInterval = await tx.attendanceWorkInterval.findFirst({
      where: { sessionId, status: 'active' }
    });
    if (!activeInterval) {
      throw Object.assign(new Error('No active work interval found'), { code: 'CONFLICT' });
    }

    const activeSegment = await tx.taskTimeSegment.findFirst({
      where: { sessionId, status: 'active' }
    });

    const now = new Date();

    // Close active segment
    if (activeSegment) {
      await tx.taskTimeSegment.update({
        where: { id: activeSegment.id },
        data: {
          endTime: now,
          durationMinutes: minutesBetween(new Date(activeSegment.startTime), now),
          status: 'completed'
        }
      });
    }

    // Close active work interval
    await tx.attendanceWorkInterval.update({
      where: { id: activeInterval.id },
      data: {
        checkOutTime: now,
        durationMinutes: minutesBetween(new Date(activeInterval.checkInTime), now),
        status: 'completed'
      }
    });

    // Safely close/pause any active TaskWorkSession for this user
    await closeUserWorkSessionsTx(tx, ctx, ctx.userId, { endReason: 'break', now });

    // Create active break record
    await tx.breakRecord.create({
      data: {
        sessionId,
        workIntervalId: activeInterval.id,
        startTime: now
      }
    });

    await tx.attendanceSession.update({
      where: { id: sessionId },
      data: {
        status: 'on_break',
        // Preserve currentTaskId so we know which task to resume or revalidate!
      }
    });

    return tx.attendanceSession.findUnique({
      where: { id: sessionId },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      }
    });
  });
}

// ── END BREAK (OPTION B ENFORCEMENT) ──────────────────────────────────────────
export async function endBreak(ctx: AuthContext, sessionId: string, payload?: { replacementTaskId?: string; replacementProjectId?: string }) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });

    const [session] = await tx.$queryRaw<any[]>`
      SELECT * FROM "AttendanceSession" WHERE id = ${sessionId} FOR UPDATE;
    `;
    if (!session) throw Object.assign(new Error('Session not found'), { code: 'NOT_FOUND' });
    if (session.userId !== ctx.userId || session.firmId !== ctx.firmId) {
      throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });
    }
    if (session.status !== 'on_break') {
      throw Object.assign(new Error('Cannot end break: not on break'), { code: 'CONFLICT' });
    }

    const openBreak = await tx.breakRecord.findFirst({
      where: { sessionId, endTime: null },
      orderBy: { startTime: 'desc' }
    });
    if (!openBreak) {
      throw Object.assign(new Error('No open break record found'), { code: 'CONFLICT' });
    }

    // Rule 6: ending a break NEVER resumes a task. No task session or compatibility segment is opened and the
    // pre-break task is not carried over; the staff member explicitly starts a task afterwards.
    void payload;
    const targetProjectId: string | null = null;
    const targetTaskId: string | null = null;

    const now = new Date();

    // 1. Close open BreakRecord
    await tx.breakRecord.update({
      where: { id: openBreak.id },
      data: {
        endTime: now,
        durationMinutes: minutesBetween(new Date(openBreak.startTime), now)
      }
    });

    // 2. Determine next interval index
    const lastInterval = await tx.attendanceWorkInterval.findFirst({
      where: { sessionId },
      orderBy: { intervalIndex: 'desc' }
    });
    const nextIntervalIndex = (lastInterval?.intervalIndex ?? 0) + 1;

    // 3. Create new AttendanceWorkInterval
    const newInterval = await tx.attendanceWorkInterval.create({
      data: {
        sessionId,
        intervalIndex: nextIntervalIndex,
        checkInTime: now,
        status: 'active'
      }
    });

    // 5. Update session
    await tx.attendanceSession.update({
      where: { id: sessionId },
      data: {
        status: 'working',
        currentProjectId: targetProjectId,
        currentTaskId: targetTaskId
      }
    });

    return tx.attendanceSession.findUnique({
      where: { id: sessionId },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      }
    });
  });
}

// ── INTERIM DEPARTURE (SHIFT CHECKOUT) ───────────────────────────────────────
export async function interimDeparture(ctx: AuthContext, sessionId: string, note?: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });

    const [session] = await tx.$queryRaw<any[]>`
      SELECT * FROM "AttendanceSession" WHERE id = ${sessionId} FOR UPDATE;
    `;
    if (!session) throw Object.assign(new Error('Session not found'), { code: 'NOT_FOUND' });
    if (session.userId !== ctx.userId && ctx.role !== 'admin') {
      throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });
    }
    if (session.status !== 'working') {
      throw Object.assign(new Error('Can only do interim departure while actively working'), { code: 'CONFLICT' });
    }

    const activeInterval = await tx.attendanceWorkInterval.findFirst({
      where: { sessionId, status: 'active' }
    });
    if (!activeInterval) {
      throw Object.assign(new Error('No active work interval found'), { code: 'CONFLICT' });
    }

    const activeSegment = await tx.taskTimeSegment.findFirst({
      where: { sessionId, status: 'active' }
    });

    const now = new Date();

    if (activeSegment) {
      await tx.taskTimeSegment.update({
        where: { id: activeSegment.id },
        data: {
          endTime: now,
          durationMinutes: minutesBetween(new Date(activeSegment.startTime), now),
          status: 'completed'
        }
      });
    }

    await tx.attendanceWorkInterval.update({
      where: { id: activeInterval.id },
      data: {
        checkOutTime: now,
        durationMinutes: minutesBetween(new Date(activeInterval.checkInTime), now),
        status: 'completed',
        checkoutNote: note ?? 'Interim departure'
      }
    });

    // Safely close/pause any active TaskWorkSession for this user
    await closeUserWorkSessionsTx(tx, ctx, session.userId, { endReason: 'interim_departure', now });

    // Compute updated work minutes so far
    const allIntervals = await tx.attendanceWorkInterval.findMany({ where: { sessionId } });
    const totalWorkMinutes = allIntervals.reduce((sum: number, i: any) => sum + (i.durationMinutes ?? 0), 0);

    // Keep session open! Status transitions to 'idle' (open session, no active interval), checkOutTime remains null
    const updated = await tx.attendanceSession.update({
      where: { id: sessionId },
      data: {
        status: 'idle', // Open daily session with no active work interval
        checkOutTime: null,
        currentProjectId: null,
        currentTaskId: null,
        totalWorkMinutes
      },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      }
    });

    return updated;
  });
}

// ── GET CHECKOUT PREVIEW ──────────────────────────────────────────────────────
export async function getCheckoutPreview(ctx: AuthContext, sessionId: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });

    const session = await tx.attendanceSession.findUnique({
      where: { id: sessionId },
      include: {
        workIntervals: true,
        taskSegments: true,
        breakRecords: true
      }
    });
    if (!session) throw Object.assign(new Error('Session not found'), { code: 'NOT_FOUND' });
    if (session.userId !== ctx.userId && ctx.role !== 'admin') {
      throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });
    }

    const now = new Date();

    // Calculate active interval minutes if active
    let activeIntervalMins = 0;
    const activeInterval = session.workIntervals.find((i: any) => i.status === 'active');
    if (activeInterval) {
      activeIntervalMins = minutesBetween(new Date(activeInterval.checkInTime), now);
    }

    const closedIntervalMins = session.workIntervals
      .filter((i: any) => i.status !== 'active')
      .reduce((sum: number, i: any) => sum + (i.durationMinutes ?? 0), 0);
    const totalWorkMinutes = closedIntervalMins + activeIntervalMins;

    // Calculate breaks
    let activeBreakMins = 0;
    const activeBreak = session.breakRecords.find((b: any) => !b.endTime);
    if (activeBreak) {
      activeBreakMins = minutesBetween(new Date(activeBreak.startTime), now);
    }
    const closedBreakMins = session.breakRecords
      .filter((b: any) => b.endTime)
      .reduce((sum: number, b: any) => sum + (b.durationMinutes ?? 0), 0);
    const totalBreakMinutes = closedBreakMins + activeBreakMins;

    const totalElapsedMinutes = minutesBetween(new Date(session.checkInTime), now);

    // Task breakdowns
    const taskMap = new Map();
    for (const seg of session.taskSegments) {
      const duration = seg.endTime ? (seg.durationMinutes ?? 0) : minutesBetween(new Date(seg.startTime), now);
      const curr = taskMap.get(seg.taskId) || { taskId: seg.taskId, projectId: seg.projectId, minutes: 0 };
      curr.minutes += duration;
      taskMap.set(seg.taskId, curr);
    }

    return {
      sessionId: session.id,
      date: session.date,
      checkInTime: session.checkInTime,
      previewCheckoutTime: now,
      totalWorkMinutes,
      totalBreakMinutes,
      totalElapsedMinutes,
      intervalsCount: session.workIntervals.length,
      taskBreakdown: Array.from(taskMap.values())
    };
  });
}

// ── FINAL DAILY CHECKOUT ──────────────────────────────────────────────────────
export async function checkOut(ctx: AuthContext, sessionId: string, note?: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" });

    const [session] = await tx.$queryRaw<any[]>`
      SELECT * FROM "AttendanceSession" WHERE id = ${sessionId} FOR UPDATE;
    `;
    if (!session) throw Object.assign(new Error("Session not found"), { code: "NOT_FOUND" });
    if (session.userId !== ctx.userId && ctx.role !== 'admin') {
      throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" });
    }

    const now = new Date();

    // 1. Close any open break record
    const openBreaks = await tx.breakRecord.findMany({ where: { sessionId, endTime: null } });
    for (const brk of openBreaks) {
      await tx.breakRecord.update({
        where: { id: brk.id },
        data: {
          endTime: now,
          durationMinutes: minutesBetween(new Date(brk.startTime), now)
        }
      });
    }

    // 2. Close any open task segment
    const openSegments = await tx.taskTimeSegment.findMany({ where: { sessionId, status: 'active' } });
    for (const seg of openSegments) {
      await tx.taskTimeSegment.update({
        where: { id: seg.id },
        data: {
          endTime: now,
          durationMinutes: minutesBetween(new Date(seg.startTime), now),
          status: 'completed'
        }
      });
    }

    // 3. Close any open work interval
    const openIntervals = await tx.attendanceWorkInterval.findMany({ where: { sessionId, status: 'active' } });
    for (const interval of openIntervals) {
      await tx.attendanceWorkInterval.update({
        where: { id: interval.id },
        data: {
          checkOutTime: now,
          durationMinutes: minutesBetween(new Date(interval.checkInTime), now),
          status: 'completed',
          checkoutNote: note ?? 'Final daily checkout'
        }
      });
    }

    // 4. Safely close any active TaskWorkSession for this user
    await closeUserWorkSessionsTx(tx, ctx, session.userId, { endReason: 'checkout', now });

    // Recalculate definitive aggregate totals
    const allIntervals = await tx.attendanceWorkInterval.findMany({ where: { sessionId } });
    const allBreaks = await tx.breakRecord.findMany({ where: { sessionId } });

    const totalWorkMinutes = allIntervals.reduce((sum: number, i: any) => sum + (i.durationMinutes ?? 0), 0);
    const totalBreakMinutes = allBreaks.reduce((sum: number, b: any) => sum + (b.durationMinutes ?? 0), 0);
    const totalElapsedMinutes = minutesBetween(new Date(session.checkInTime), now);

    const updated = await tx.attendanceSession.update({
      where: { id: sessionId },
      data: {
        status: "checked_out",
        checkOutTime: now,
        currentTaskId: null,
        currentProjectId: null,
        totalWorkMinutes,
        totalBreakMinutes,
        totalElapsedMinutes
      },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      }
    });

    await tx.activityLog.create({
      data: {
        firmId: session.firmId,
        userId: session.userId,
        entity: "attendance",
        entityId: sessionId,
        action: "checked_out",
        description: `Final checkout: ${totalWorkMinutes}m work, ${totalBreakMinutes}m break, ${totalElapsedMinutes}m elapsed`
      }
    });

    return updated;
  });
}

// ── MISSED CHECKOUT MANAGEMENT & ADMIN RESOLUTION ───────────────────────────
/** A session that is still "open" (working / on break / idle) on a date before today is a missed checkout. */
const OPEN_SESSION_STATUSES = ["working", "on_break", "idle"];

/**
 * Flags every unclosed prior-day session of the firm - non-destructively - in ONE statement (perf audit C5.1).
 * It used to be a loop of 3 writes per stale session inside the GET (45 stale sessions = 160 round trips, and
 * concurrent callers queued on each other's row locks for ~2 s).
 *
 * Per stale session (firm-local date < today, status working/on_break/idle, not yet flagged):
 *   - session:  status 'missed_checkout', isFlagged true, flaggedReason 'UNCLOSED_PAST_SESSION'
 *   - work intervals with status 'active' -> 'abandoned'
 *   - task time segments with status 'active' -> 'completed'
 * (Breaks are deliberately left as they were - same as before.)
 * `FOR UPDATE SKIP LOCKED` with a fixed id order means concurrent sweeps never wait for or deadlock with each other:
 * a second caller simply skips rows the first one holds and finds nothing left to do. Idempotent.
 * Raw SQL bypasses Prisma's @updatedAt, so updatedAt is set explicitly (as UTC wall-clock, like Prisma writes it). Runs inside withAuthTx, so RLS applies.
 */
export async function flagStaleSessions(
  tx: AuthTx,
  firmId: string,
  today: string
): Promise<{ sessions: number; intervals: number; segments: number }> {
  const rows = await tx.$queryRaw<{ sessions: number; intervals: number; segments: number }[]>`
    WITH stale AS (
      SELECT id FROM "AttendanceSession"
      WHERE "firmId" = ${firmId} AND date < ${today}
        AND status IN ('working', 'on_break', 'idle') AND "isFlagged" = false
      ORDER BY id
      FOR UPDATE SKIP LOCKED
    ), s AS (
      UPDATE "AttendanceSession" a
      SET status = 'missed_checkout', "isFlagged" = true, "flaggedReason" = 'UNCLOSED_PAST_SESSION', "updatedAt" = (now() AT TIME ZONE 'UTC')
      FROM stale WHERE a.id = stale.id
      RETURNING a.id
    ), i AS (
      UPDATE "AttendanceWorkInterval" w SET status = 'abandoned'
      WHERE w."sessionId" IN (SELECT id FROM s) AND w.status = 'active'
      RETURNING w.id
    ), t AS (
      UPDATE "TaskTimeSegment" g SET status = 'completed'
      WHERE g."sessionId" IN (SELECT id FROM s) AND g.status = 'active'
      RETURNING g.id
    )
    SELECT (SELECT count(*) FROM s)::int AS sessions,
           (SELECT count(*) FROM i)::int AS intervals,
           (SELECT count(*) FROM t)::int AS segments`;
  return rows[0] ?? { sessions: 0, intervals: 0, segments: 0 };
}

const MISSED_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  avatarInitials: true,
  avatarColor: true,
  designation: true,
} as const;

/**
 * Sessions that are missed checkouts: already flagged ones plus any not yet flagged stale ones.
 * Perf audit C5.3: this is a PURE READ now (the flagging moved to sweepMissedCheckouts / POST .../sweep). A stale
 * session that has not been flagged yet is presented exactly as it will look after the sweep (missed_checkout,
 * flagged, reason UNCLOSED_PAST_SESSION), so the list is identical before and after the sweep runs.
 * resolveMissedCheckout works on any of these sessions, flagged or not.
 */
function presentAsMissed<T extends { isFlagged: boolean; status: string; flaggedReason: string | null }>(row: T): T {
  if (row.isFlagged) return row;
  return { ...row, status: "missed_checkout", isFlagged: true, flaggedReason: row.flaggedReason ?? "UNCLOSED_PAST_SESSION" };
}

/**
 * Explicit sweep (POST /attendance/missed-checkouts/sweep): permanently flags the firm's unclosed prior-day sessions.
 * Idempotent and safe to run concurrently (see flagStaleSessions). Same roles as reading the list.
 */
export async function sweepMissedCheckouts(ctx: AuthContext) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId || (ctx.role !== 'admin' && ctx.role !== 'team_lead')) {
      throw Object.assign(new Error("Unauthorized: Privileged role required"), { code: "FORBIDDEN" });
    }
    const tz = await getFirmTimezone(tx, ctx.firmId);
    return flagStaleSessions(tx, ctx.firmId, getTodayInTimezone(tz));
  });
}

export async function getMissedCheckouts(ctx: AuthContext, options?: { view?: "list" }) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId || (ctx.role !== 'admin' && ctx.role !== 'team_lead')) {
      throw Object.assign(new Error("Unauthorized: Privileged role required"), { code: "FORBIDDEN" });
    }

    const tz = await getFirmTimezone(tx, ctx.firmId);
    const today = getTodayInTimezone(tz);
    const missedWhere = {
      firmId: ctx.firmId,
      OR: [
        { isFlagged: true },
        { date: { lt: today }, status: { in: OPEN_SESSION_STATUSES }, isFlagged: false },
      ],
    };

    // Perf audit C5.2: the Attendance tab only reads these fields; the nested intervals/segments/breaks of every
    // flagged session (~2 KB each) were never used. Opt-in so the default response stays unchanged.
    if (options?.view === "list") {
      const slim = await tx.attendanceSession.findMany({
        where: missedWhere,
        select: {
          id: true,
          userId: true,
          date: true,
          checkInTime: true,
          status: true,
          isFlagged: true,
          flaggedReason: true,
          user: { select: MISSED_USER_SELECT },
        },
        orderBy: { date: 'desc' },
      });
      return slim.map(presentAsMissed);
    }

    const full = await tx.attendanceSession.findMany({
      where: missedWhere,
      include: {
        user: {
          select: MISSED_USER_SELECT
        },
        workIntervals: true,
        taskSegments: true,
        breakRecords: true
      },
      orderBy: { date: 'desc' }
    });
    return full.map(presentAsMissed);
  });
}

export async function resolveMissedCheckout(ctx: AuthContext, data: {
  sessionId: string;
  resolutionType: 'OFFICE_HOURS' | 'LAST_ACTIVITY' | 'CUSTOM';
  customCheckoutTime?: string;
  resolutionNote: string;
}) {
  if (!data.sessionId) throw Object.assign(new Error("sessionId is required"), { code: "MISSING_FIELD" });
  if (!data.resolutionType) throw Object.assign(new Error("resolutionType is required"), { code: "MISSING_FIELD" });
  const nonWhitespaceLength = (data.resolutionNote || "").replace(/\s/g, "").length;
  if (nonWhitespaceLength < 10) {
    throw Object.assign(new Error("Resolution note must contain at least 10 non-whitespace characters for audit compliance"), { code: "INVALID_REASON" });
  }

  return withAuthTx(ctx, async tx => {
    if (!ctx.userId || ctx.role !== 'admin') {
      throw Object.assign(new Error("Unauthorized: Admin role required"), { code: "FORBIDDEN" });
    }

    const [session] = await tx.$queryRaw<any[]>`
      SELECT * FROM "AttendanceSession" WHERE id = ${data.sessionId} FOR UPDATE;
    `;
    if (!session || session.firmId !== ctx.firmId) {
      throw Object.assign(new Error("Session not found"), { code: "NOT_FOUND" });
    }

    let resolvedCheckout: Date;

    if (data.resolutionType === 'OFFICE_HOURS') {
      const firm = await tx.firm.findUnique({
        where: { id: ctx.firmId },
        select: { timezone: true, officeEndTime: true }
      });

      const firmTimezone = firm?.timezone;
      const officeClosingTime = firm?.officeEndTime;

      if (!firmTimezone || !officeClosingTime) {
        throw Object.assign(
          new Error("Firm timezone or office closing time is not configured. Please configure firm settings or provide an explicit custom checkout time."),
          { code: "CONFIG_UNAVAILABLE" }
        );
      }

      const sessionDateStr = session.date.slice(0, 10);
      try {
        resolvedCheckout = localTimeToUtc(sessionDateStr, officeClosingTime, firmTimezone);
      } catch (err: any) {
        throw Object.assign(
          new Error(`Failed to calculate office closing timestamp in timezone '${firmTimezone}': ${err.message}`),
          { code: "TIMEZONE_CALCULATION_FAILED" }
        );
      }
    } else if (data.resolutionType === 'LAST_ACTIVITY') {
      // Find latest timestamp across task segments and breaks
      const lastSegment = await tx.taskTimeSegment.findFirst({
        where: { sessionId: data.sessionId },
        orderBy: { startTime: 'desc' }
      });
      resolvedCheckout = lastSegment?.endTime || lastSegment?.startTime || session.checkInTime;
    } else {
      if (!data.customCheckoutTime) {
        throw Object.assign(new Error("customCheckoutTime is required for CUSTOM resolution"), { code: "MISSING_FIELD" });
      }
      resolvedCheckout = new Date(data.customCheckoutTime);
    }

    if (resolvedCheckout < new Date(session.checkInTime)) {
      throw Object.assign(new Error("Resolved checkout time cannot be earlier than check-in time"), { code: "CONFLICT" });
    }

    const now = new Date();

    // Close any open intervals
    await tx.attendanceWorkInterval.updateMany({
      where: { sessionId: data.sessionId, checkOutTime: null },
      data: {
        checkOutTime: resolvedCheckout,
        durationMinutes: minutesBetween(new Date(session.checkInTime), resolvedCheckout),
        status: 'admin_resolved',
        isAdjusted: true
      }
    });

    // Close any open segments
    await tx.taskTimeSegment.updateMany({
      where: { sessionId: data.sessionId, endTime: null },
      data: {
        endTime: resolvedCheckout,
        durationMinutes: minutesBetween(new Date(session.checkInTime), resolvedCheckout),
        status: 'admin_resolved'
      }
    });

    const totalWorkMinutes = minutesBetween(new Date(session.checkInTime), resolvedCheckout);
    const totalElapsedMinutes = totalWorkMinutes;

    const updated = await tx.attendanceSession.update({
      where: { id: data.sessionId },
      data: {
        status: 'checked_out',
        checkOutTime: resolvedCheckout,
        isFlagged: false,
        resolvedById: ctx.userId,
        resolutionType: data.resolutionType,
        resolutionNote: data.resolutionNote.trim(),
        resolvedAt: now,
        totalWorkMinutes,
        totalElapsedMinutes
      },
      include: {
        workIntervals: true,
        taskSegments: true,
        breakRecords: true
      }
    });

    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "attendance",
        entityId: data.sessionId,
        action: "admin_resolved",
        description: `Admin resolved missed checkout using ${data.resolutionType}: ${data.resolutionNote}`
      }
    });

    return updated;
  });
}

// ── GET attendance history for a user ────────────────────────────────────────
export async function getAttendanceHistory(ctx: AuthContext, userId: string, limit = 30) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" });
    if (userId !== ctx.userId) {
      // Staff and Accounts never see a colleague's attendance history; Team Leads only within their lead/member projects.
      if (ctx.role === "staff" || ctx.role === "accounts") throw Object.assign(new Error("Not found"), { code: "NOT_FOUND", statusCode: 404 });
      if (ctx.role === "team_lead") {
        const shared = await tx.projectStaff.findFirst({
          where: { userId, project: { firmId: ctx.firmId, OR: leadProjectScope(ctx.userId).OR } },
          select: { userId: true },
        });
        if (!shared) throw Object.assign(new Error("Not found"), { code: "NOT_FOUND", statusCode: 404 });
      }
    }
    const history = await tx.attendanceSession.findMany({
      where: { firmId: ctx.firmId, userId },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      },
      orderBy: { date: "desc" },
      take: limit
    });
    // Approved accidental-checkout corrections are a ledger ON TOP of the stored totals (the stored record is never edited).
    return withEffectiveMinutesTx(tx, ctx.firmId, history);
  });
}

// ── GET firm-wide attendance for a date (admin view) ─────────────────────────
export async function getFirmAttendance(ctx: AuthContext, firmId: string, date?: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" });
    const tz = await getFirmTimezone(tx, ctx.firmId);
    const targetDate = date ?? getTodayInTimezone(tz);

    const rawRows = await tx.attendanceSession.findMany({
      where: { firmId: ctx.firmId, date: targetDate },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            avatarInitials: true,
            avatarColor: true,
            designation: true,
            role: true
          }
        },
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        taskSegments: { orderBy: { startTime: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } }
      },
      orderBy: { checkInTime: "asc" }
    });
    const rows = await withEffectiveMinutesTx(tx, ctx.firmId, rawRows);

    // D6: Accounts sees colleague attendance SUMMARIES only: never task segments, breaks or the current task.
    if (ctx.role === "accounts") {
      return rows.map(r => {
        if (r.userId === ctx.userId) return r;
        return { ...r, taskSegments: [], breakRecords: [], currentTaskId: null, currentProjectId: null, flaggedReason: null, resolutionNote: null };
      });
    }
    // D2 (final): staff see only their OWN attendance row; nothing about colleagues (no availability, times, tasks or breaks).
    if (ctx.role === "staff") return rows.filter(r => r.userId === ctx.userId);

    return rows;
  });
}

// ── GET task-based time breakdown for a session ───────────────────────────────
export async function getTaskTimeBreakdown(ctx: AuthContext, sessionId: string) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error("Unauthorized"), { code: "UNAUTHORIZED" });
    const owner = await tx.attendanceSession.findFirst({ where: { id: sessionId, firmId: ctx.firmId }, select: { userId: true } });
    if (!owner) throw Object.assign(new Error("Not found"), { code: "NOT_FOUND", statusCode: 404 });
    if (owner.userId !== ctx.userId) {
      if (ctx.role === "staff" || ctx.role === "accounts") throw Object.assign(new Error("Not found"), { code: "NOT_FOUND", statusCode: 404 });
      if (ctx.role === "team_lead") {
        const shared = await tx.projectStaff.findFirst({
          where: { userId: owner.userId, project: { firmId: ctx.firmId, OR: leadProjectScope(ctx.userId).OR } },
          select: { userId: true },
        });
        if (!shared) throw Object.assign(new Error("Not found"), { code: "NOT_FOUND", statusCode: 404 });
      }
    }
    const segments = await tx.taskTimeSegment.findMany({
      where: { sessionId },
      orderBy: { startTime: "asc" }
    });

    const breakdown = new Map();
    for (const seg of segments) {
      const existing = breakdown.get(seg.taskId);
      if (existing) {
        existing.totalMinutes += seg.durationMinutes ?? 0;
      } else {
        breakdown.set(seg.taskId, {
          taskId: seg.taskId,
          projectId: seg.projectId,
          totalMinutes: seg.durationMinutes ?? 0
        });
      }
    }
    return Array.from(breakdown.values());
  });
}

// ── STOP COUNTING ─────────────────────────────────────────────────────────────
export async function stopCounting(ctx: AuthContext) {
  return withAuthTx(ctx, async tx => {
    if (!ctx.userId) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHORIZED' });

    const session = await tx.attendanceSession.findFirst({
      where: { firmId: ctx.firmId, userId: ctx.userId, status: { in: ['working', 'on_break'] } },
      include: { taskSegments: { orderBy: { startTime: 'desc' } } }
    });
    if (!session) {
      throw Object.assign(new Error('No active attendance session'), { code: 'NOT_CHECKED_IN' });
    }

    const now = new Date();
    const currentSegment = session.taskSegments.find((s: any) => !s.endTime);

    if (currentSegment) {
      const duration = Math.floor((now.getTime() - new Date(currentSegment.startTime).getTime()) / 60000);
      await tx.taskTimeSegment.update({
        where: { id: currentSegment.id },
        data: { endTime: now, durationMinutes: duration, status: 'completed' }
      });
    }

    // The compatibility segment and the authoritative work session stop together (live session only; stale ones stay open).
    await closeUserWorkSessionsTx(tx, ctx, ctx.userId, { endReason: 'paused', now });

    const updated = await tx.attendanceSession.update({
      where: { id: session.id },
      data: { currentProjectId: null, currentTaskId: null }
    });
    return { ...updated, hadOpenSegment: !!currentSegment };
  });
}

// ── WEEKLY ATTENDANCE (one row per active team member, Monday to Friday) ──────
export interface WeeklyAttendanceDay {
  date: string;
  status: "present" | "late" | "on_leave" | "absent" | "upcoming";
  /** null when a check-in has no recorded total yet: working now, or a past day that was never checked out */
  hours: number | null;
}
export interface WeeklyAttendanceRow { userId: string; userName: string; role: string; days: WeeklyAttendanceDay[]; totalHours: number }

const toHours = (minutes: number) => Math.round(minutes / 6) / 10;

/** The current week in the firm's timezone. Hours are the stored totals plus approved corrections, as everywhere else. */
export async function getWeeklyAttendance(ctx: AuthContext, opts: { today?: string } = {}): Promise<WeeklyAttendanceRow[]> {
  // D2: colleague attendance, so Staff never receive it (server-side, not a UI hide).
  if (ctx.role === "staff") {
    throw Object.assign(new Error("Forbidden: firm-wide attendance is not available to Staff"), { statusCode: 403 });
  }
  return withAuthTx(ctx, async (tx) => {
    const today = opts.today ?? getTodayInTimezone(await getFirmTimezone(tx, ctx.firmId));
    const monday = weekStartMonday(today);
    const dates = Array.from({ length: 5 }, (_, i) => {
      const d = new Date(`${monday}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
    const friday = dates[4];

    const users = await tx.user.findMany({
      where: { firmId: ctx.firmId, status: "active" },
      select: { id: true, name: true, designation: true, role: true },
      orderBy: { name: "asc" },
    });
    const ids = users.map((u) => u.id);
    const sessions = await withEffectiveMinutesTx(tx, ctx.firmId, await tx.attendanceSession.findMany({
      where: { firmId: ctx.firmId, userId: { in: ids }, date: { gte: monday, lte: friday } },
      select: { id: true, userId: true, date: true, checkOutTime: true, lateStatus: true, totalWorkMinutes: true },
    }));
    const leaveScope = await leaveVisibleUserIdsTx(tx, ctx);
    const leaves = await tx.leaveRequest.findMany({
      where: { firmId: ctx.firmId, userId: { in: leaveScope ?? ids }, status: "approved", startDate: { lte: friday }, endDate: { gte: monday } },
      select: { userId: true, startDate: true, endDate: true },
    });
    const sessionOf = new Map(sessions.map((s) => [`${s.userId}|${s.date}`, s]));

    return users.map((u) => {
      let minutes = 0;
      const days = dates.map((date): WeeklyAttendanceDay => {
        const s = sessionOf.get(`${u.id}|${date}`);
        // Recorded work wins over leave on the same day, so the day cells always add up to the weekly total.
        if (s) {
          minutes += s.effectiveWorkMinutes;
          return { date, status: s.lateStatus === "late" ? "late" : "present", hours: s.checkOutTime || s.effectiveWorkMinutes > 0 ? toHours(s.effectiveWorkMinutes) : null };
        }
        if (leaves.some((l) => l.userId === u.id && l.startDate <= date && l.endDate >= date)) return { date, status: "on_leave", hours: null };
        return { date, status: date > today ? "upcoming" : "absent", hours: null };
      });
      return { userId: u.id, userName: u.name, role: u.designation || u.role, days, totalHours: toHours(minutes) };
    });
  });
}
