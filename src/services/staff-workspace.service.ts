/**
 * ARCH OS - Staff Workspace Aggregation Service
 *
 * Implements high-performance, single-round-trip workspace data for Staff:
 * - Workday status (attendance, accumulated workday time, active break/departure)
 * - Active task session (live task timer, duration, project details)
 * - Assigned task queue with sequential start eligibility
 * - Active post-completion client revisions
 * - NO colleague availability, attendance or leave data of any kind (D2 final decision)
 * - Open stale sessions requiring declaration
 */

import { withAuthTx, type AuthTx } from "@/lib/db-tx";
import type { AuthContext } from "@/services/auth.service";
import { getTodayInTimezone, getDateInTimezone } from "@/lib/timezone";
import { getFirmTimezone, getActiveUserSessionTx } from "@/lib/work-session-coordinator";
import { classifyWorkSession } from "@/lib/work-session-classifier";
import { getApprovedCorrectionMinutesTx } from "./attendance-correction.service";

/** Task statuses a staff member may start / resume (identical to the coordinator's STARTABLE_STATES). */
const WORKSPACE_STARTABLE_STATUSES = ["todo", "assigned", "active", "in_progress", "revision_requested"];

export async function getStaffWorkspaceData(ctx: AuthContext) {
  return withAuthTx(ctx, async tx => {
    const tz = await getFirmTimezone(tx, ctx.firmId);
    const now = new Date();
    const today = getTodayInTimezone(tz);

    // 1. Workday / Attendance Status for Today
    const attendanceSession = await tx.attendanceSession.findUnique({
      where: {
        firmId_userId_date: {
          firmId: ctx.firmId,
          userId: ctx.userId,
          date: today,
        },
      },
      include: {
        workIntervals: { orderBy: { intervalIndex: "asc" } },
        breakRecords: { orderBy: { startTime: "asc" } },
      },
    });

    let workdayStatus: "not_checked_in" | "working" | "on_break" | "interim_away" | "checked_out" = "not_checked_in";
    let accumulatedWorkSeconds = 0;
    let accumulatedBreakSeconds = 0;
    let activeBreak = null;
    let checkInTime: string | null = null;
    let checkOutTime: string | null = null;

    if (attendanceSession) {
      checkInTime = attendanceSession.checkInTime.toISOString();
      checkOutTime = attendanceSession.checkOutTime ? attendanceSession.checkOutTime.toISOString() : null;

      if (attendanceSession.status === "checked_out" || attendanceSession.status === "missed_checkout" || attendanceSession.status === "completed" || attendanceSession.checkOutTime !== null) {
        workdayStatus = "checked_out";
      } else if (attendanceSession.status === "on_break") {
        workdayStatus = "on_break";
      } else if (attendanceSession.status === "idle" || attendanceSession.status === "interim_away") {
        workdayStatus = "interim_away";
      } else {
        workdayStatus = "working";
      }

      // Calculate accumulated work intervals
      for (const interval of attendanceSession.workIntervals) {
        const start = new Date(interval.checkInTime).getTime();
        const end = interval.checkOutTime ? new Date(interval.checkOutTime).getTime() : now.getTime();
        accumulatedWorkSeconds += Math.max(0, Math.round((end - start) / 1000));
      }

      // Calculate accumulated breaks & find active break
      for (const brk of attendanceSession.breakRecords) {
        const start = new Date(brk.startTime).getTime();
        if (brk.endTime) {
          accumulatedBreakSeconds += Math.max(0, Math.round((new Date(brk.endTime).getTime() - start) / 1000));
        } else {
          accumulatedBreakSeconds += Math.max(0, Math.round((now.getTime() - start) / 1000));
          activeBreak = {
            id: brk.id,
            startTime: brk.startTime.toISOString(),
            elapsedSeconds: Math.max(0, Math.round((now.getTime() - start) / 1000)),
          };
        }
      }
    }

    // 2. Authoritative Active Task Work Session
    const activeSession = await getActiveUserSessionTx(tx, ctx.firmId, ctx.userId);
    let activeTaskSession = null;

    if (activeSession) {
      const startMs = new Date(activeSession.startedAt).getTime();
      const elapsedSeconds = Math.max(0, Math.round((now.getTime() - startMs) / 1000));

      activeTaskSession = {
        id: activeSession.id,
        taskId: activeSession.taskId,
        taskTitle: activeSession.task?.title,
        taskStatus: activeSession.task?.status,
        projectId: activeSession.task?.projectId,
        projectName: activeSession.task?.project?.name,
        stageId: activeSession.task?.stageId,
        stageName: activeSession.task?.stage?.name,
        startedAt: activeSession.startedAt.toISOString(),
        elapsedSeconds,
        isClientRevision: Boolean(activeSession.clientRevisionId),
        clientRevisionId: activeSession.clientRevisionId,
        clientRevision: activeSession.clientRevision
          ? {
              id: activeSession.clientRevision.id,
              revisionNumber: activeSession.clientRevision.revisionNumber,
              status: activeSession.clientRevision.status,
            }
          : null,
      };
    }

    // 3. Assigned Task Queue
    const assignedTasks = await tx.task.findMany({
      where: {
        firmId: ctx.firmId,
        assigneeId: ctx.userId,
        isArchived: false,
        // Same set the server accepts when a task is started (coordinator / attendance): a released task is todo | assigned | active.
        status: { in: WORKSPACE_STARTABLE_STATUSES },
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            status: true,
          },
        },
        stage: {
          select: {
            id: true,
            name: true,
            order: true,
          },
        },
      },
      orderBy: [
        { priority: "desc" },
        { dueDate: "asc" },
      ],
    });

    const formattedTasks = assignedTasks.map(t => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      projectId: t.projectId,
      projectName: t.project?.name,
      stageId: t.stageId,
      stageName: t.stage?.name,
      isCurrentlyActive: activeSession?.taskId === t.id && !activeSession?.clientRevisionId,
      isEligibleToStart: WORKSPACE_STARTABLE_STATUSES.includes(t.status),
    }));

    // 4. Assigned Active Client Revisions
    const clientRevisions = await tx.taskClientRevision.findMany({
      where: {
        firmId: ctx.firmId,
        assigneeId: ctx.userId,
        status: { in: ["assigned", "in_progress", "rework_required"] },
      },
      include: {
        task: {
          select: {
            id: true,
            title: true,
            project: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { requestedAt: "desc" },
    });

    const formattedRevisions = clientRevisions.map(cr => ({
      id: cr.id,
      taskId: cr.taskId,
      taskTitle: cr.task?.title,
      projectName: cr.task?.project?.name,
      revisionNumber: cr.revisionNumber,
      status: cr.status,
      requestDescription: cr.requestDescription,
      clientFeedback: cr.clientFeedback,
      dueDate: cr.dueDate ? cr.dueDate.toISOString() : null,
      isCurrentlyActive: activeSession?.clientRevisionId === cr.id,
    }));

    // 6. Stale/Ambiguous Sessions Count for Current Staff
    const userOpenSessions = await tx.taskWorkSession.findMany({
      where: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        endedAt: null,
      },
      include: {
        declarations: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });

    let staleCount = 0;
    const staleSessions = userOpenSessions
      .map(s => {
        const cls = classifyWorkSession(
          {
            id: s.id,
            startedAt: s.startedAt,
            endedAt: s.endedAt,
            taskId: s.taskId,
            userId: s.userId,
            firmId: s.firmId,
            clientRevisionId: s.clientRevisionId,
          },
          {
            firmTimezone: tz,
            now,
            userOpenSessionsCount: userOpenSessions.length,
            attendanceStatus: attendanceSession?.status || null,
            attendanceDate: attendanceSession?.date || null,
          }
        );

        if (cls.classification === "stale" || cls.classification === "ambiguous") {
          staleCount++;
          return {
            id: s.id,
            taskId: s.taskId,
            startedAt: s.startedAt.toISOString(),
            classification: cls.classification,
            reasons: cls.reasons,
            pendingDeclaration: s.declarations[0]?.status === "pending" ? s.declarations[0] : null,
          };
        }
        return null;
      })
      .filter(Boolean);

    // A stale / ambiguous open session is NOT a running timer: flag it so the UI never presents it as live work.
    const staleIds = new Set(staleSessions.map((x: any) => x?.id));
    const activeIsStale = !!activeTaskSession && staleIds.has(activeTaskSession.id);
    const clearActive = <T extends { isCurrentlyActive: boolean }>(row: T): T => (activeIsStale && row.isCurrentlyActive ? { ...row, isCurrentlyActive: false } : row);

    const approvedCorrections = attendanceSession ? await getApprovedCorrectionMinutesTx(tx, ctx.firmId, [attendanceSession.id]) : {};

    return {
      workday: {
        status: workdayStatus,
        checkInTime,
        checkOutTime,
        accumulatedWorkSeconds,
        accumulatedBreakSeconds,
        // Approved accidental-checkout corrections: a ledger on top of the stored workday (display only; the record is never edited).
        approvedCorrectionMinutes: attendanceSession ? (approvedCorrections[attendanceSession.id] ?? 0) : 0,
        activeBreak,
        // The REAL attendance session id: break / interim departure / check-out are addressed by it (never by a placeholder).
        attendanceSessionId: attendanceSession?.id ?? null,
        hasAttendanceToday: Boolean(attendanceSession),
        // Lateness of today's FIRST check-in, as stored at check-in time (null for legacy rows / firms without Attendance).
        late: attendanceSession?.lateStatus
          ? { status: attendanceSession.lateStatus as "on_time" | "late" | "not_applicable", minutes: attendanceSession.lateMinutes ?? 0, reason: (attendanceSession.lateReason ?? null) as "weekend" | "holiday" | "approved_leave" | null }
          : null,
      },
      activeTaskSession: activeTaskSession ? { ...activeTaskSession, isStale: activeIsStale } : null,
      assignedTasks: formattedTasks.map(clearActive),
      clientRevisions: formattedRevisions.map(clearActive),
      staleSessions,
      staleCount,
    };
  });
}
