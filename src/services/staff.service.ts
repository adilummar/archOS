import { withAuthTx } from "@/lib/db-tx";
import { CLOSED_TASK_STATUSES, COMPLETED_TASK_STATUSES } from "@/lib/task-utils";
import { leadProjectScope, activeMembership } from "@/lib/lead-scope";
import { AuthContext } from "./auth.service";
import { prisma } from "@/lib/db";
import { withEffectiveMinutesTx } from "./attendance-correction.service";
import { getProfileTx } from "./staff-profile.service";
import { getTodayInTimezone } from "@/lib/timezone";
import { addDays as addDaysToKey } from "@/lib/staff-calendar";
import { openAndOverdue } from "@/lib/dashboard-stats";
import { annualSummaryForUsersTx } from "./leave-policy.service";

import { platformPrisma } from "@/lib/platform-db";

/**
 * Resolve the real PostgreSQL firmId from a userEmail.
 * Called by staff actions to avoid trusting stale Zustand demo IDs.
 */
async function resolveFirmId(firmId: string, userEmail?: string): Promise<string | null> {
  // 1. Try by exact ID
  const byId = await platformPrisma.firm.findUnique({
    where: {
      id: firmId
    },
    select: {
      id: true
    }
  });
  if (byId) return byId.id;

  // 2. Try by slug (firmId might actually be the URL slug e.g. "cda")
  const bySlug = await platformPrisma.firm.findUnique({
    where: {
      slug: firmId
    },
    select: {
      id: true
    }
  });
  if (bySlug) return bySlug.id;

  // 3. Try via user's email → their firmId
  if (userEmail) {
    const user = await platformPrisma.user.findUnique({
      where: {
        email: userEmail
      },
      select: {
        firmId: true
      }
    });
    if (user) return user.firmId;
  }

  // 4. Single-tenant fallback — return the only firm
  const all = await platformPrisma.firm.findMany({
    select: {
      id: true
    }
  });
  if (all.length === 1) return all[0].id;
  return null;
}

/**
 * Open and overdue task counts per person for the directory rows: ALL their open tasks (not the few carried on the row), shared task-overview
 * definitions, firm timezone. `projectIds` limits the count to those projects (a Team Lead only counts what is inside their own scope).
 */
async function taskCountsByUser(tx: any, firmId: string, userIds: string[], tz: string, projectIds: string[] | null) {
  const out = new Map<string, { open: number; overdue: number }>();
  if (userIds.length === 0) return out;
  const today = getTodayInTimezone(tz);
  const rows = await tx.task.findMany({
    where: {
      firmId, isArchived: false, assigneeId: { in: userIds },
      status: { notIn: [...CLOSED_TASK_STATUSES] },
      ...(projectIds ? { projectId: { in: projectIds } } : {}),
    },
    select: { assigneeId: true, status: true, dueDate: true, isBlocked: true },
  });
  const by = new Map<string, any[]>();
  for (const r of rows) {
    const arr = by.get(r.assigneeId) ?? [];
    arr.push({ status: r.status, dueDate: r.dueDate ? r.dueDate.toISOString() : null, isBlocked: r.isBlocked, isArchived: false });
    by.set(r.assigneeId, arr);
  }
  for (const id of userIds) out.set(id, openAndOverdue(by.get(id) ?? [], tz, today));
  return out;
}

/**
 * D6 / D7 redaction of one directory row. Admin and Team Lead rows are unchanged (Team Lead rows are already scoped to
 * their lead/member projects); the user's own row is always complete. passwordHash is never returned.
 *  - accounts: colleague attendance SUMMARY only (no task segments, breaks or current task, no assigned task list);
 *  - staff (and any other role): basic directory info ONLY (D2: no availability, attendance, leave or task data).
 */
export function redactDirectoryRow(ctx: AuthContext, s: any) {
  const { passwordHash: _ph, ...row } = s;
  void _ph;
  // An hourly cost rate is firm finance data: Admin only, not even the person's own rate (ROLE-04).
  if (ctx.role !== "admin") delete row.costRatePerHour;
  if (ctx.role !== "admin" && row.id !== ctx.userId) delete row.crmAccess;
  // Internal sign-out counter (SEC-02): no screen uses it.
  delete row.sessionVersion;
  // A Team Lead's list has no colleague phone numbers; Admin and the person themself still see them (ROLE-02).
  if (ctx.role === "team_lead" && row.id !== ctx.userId) delete row.phone;
  if (ctx.role === "admin" || ctx.role === "team_lead" || row.id === ctx.userId) return row;
  if (ctx.role === "accounts") {
    return {
      ...row,
      attendanceSessions: (row.attendanceSessions || []).map((a: any) => ({ ...a, taskSegments: [], breakRecords: [], currentTaskId: null, currentProjectId: null, flaggedReason: null, resolutionNote: null })),
      assignedTasks: [],
      taskCounts: null,
    };
  }
  // D2 (final): staff see NOTHING about a colleague's availability, attendance, leave or task activity.
  // Only basic directory information survives; there is no availability/present/leave field at all.
  return {
    id: row.id, name: row.name, avatarInitials: row.avatarInitials, avatarColor: row.avatarColor,
    designation: row.designation, role: row.role, status: row.status,
    attendanceSessions: [], assignedTasks: [], leaveRequests: [], todayApprovedLeave: null,
  };
}

/**
 * Get all staff for admin view — every active user in the firm
 * with their today's attendance session.
 */
export async function getStaffWithAttendance(
  ctx: AuthContext,
  firmId: string,
  userEmail?: string,
  options?: { includeInactive?: boolean }
) {
  return withAuthTx(ctx, async tx => {
    // ctx.firmId was resolved from the database by getAuthContext, so when it is passed in no lookup
    // is needed (perf audit F-13). Slug/email fallbacks still apply to any other caller input.
    const realFirmId = firmId === ctx.firmId ? firmId : await resolveFirmId(firmId, userEmail);
    if (!realFirmId) return [];
    // "today" is the FIRM's calendar day (attendance sessions are keyed by firm-local date), not the UTC day
    const tzRow = await tx.firm.findUnique({ where: { id: realFirmId }, select: { timezone: true } });
    const firmTz = tzRow?.timezone || "Asia/Kolkata";
    const today = getTodayInTimezone(firmTz);
    const currentYear = new Date().getFullYear();

    const userWhere: any = { firmId: realFirmId };
    if (!options?.includeInactive && ctx.role !== "admin") {
      userWhere.status = "active";
    }

    const [firm, staff] = await Promise.all([
      tx.firm.findUnique({
        where: { id: realFirmId },
        select: { timezone: true, officeStartTime: true, annualLeaveQuota: true, workweekDays: true }
      }),
      tx.user.findMany({
        where: userWhere,
        include: {
          attendanceSessions: {
            where: {
              date: today
            },
            include: {
              taskSegments: {
                orderBy: {
                  startTime: "desc"
                },
                take: 10
              },
              breakRecords: {
                orderBy: {
                  startTime: "desc"
                },
                take: 5
              }
            },
            take: 1
          },
          assignedTasks: {
            where: { status: { notIn: [...CLOSED_TASK_STATUSES] } },
            include: {
              project: {
                select: {
                  id: true,
                  name: true
                }
              }
            },
            orderBy: {
              dueDate: "asc"
            },
            take: 5
          },
          leaveRequests: {
            where: {
              status: "approved",
              startDate: { gte: `${currentYear}-01-01` }
            }
          }
        },
        orderBy: {
          name: "asc"
        }
      })
    ]);

    const counts = await taskCountsByUser(tx, realFirmId, (staff as any[]).map((u: any) => u.id), firmTz, null);
    // Annual balance from the leave policy (only Annual days come off Annual; allowances, carry forward and extra leave count).
    const annual = await annualSummaryForUsersTx(tx, realFirmId, (staff as any[]).map((u: any) => u.id));
    return (staff as any[]).map((s: any) => {
      const todayApprovedLeave = s.leaveRequests?.find((l: any) => l.startDate <= today && l.endDate >= today) ?? null;
      const totalLeaveDaysThisYear = (s.leaveRequests || []).reduce((sum: number, l: any) => sum + (l.days || 0), 0);
      const leaveBalance = annual.get(s.id)?.left ?? 0;
      const annualQuota = annual.get(s.id)?.allowed ?? firm?.annualLeaveQuota ?? 21;

      return redactDirectoryRow(ctx, {
        ...s,
        taskCounts: counts.get(s.id) ?? { open: 0, overdue: 0 },
        todayApprovedLeave,
        totalLeaveDaysThisYear,
        leaveBalance,
        annualQuota,
        firmPolicy: firm
      });
    });
  });
}

/**
 * Get staff for team lead view — only staff assigned to projects
 * where teamLeadId === leadId.
 */
export async function getTeamLeadStaffWithAttendance(ctx: AuthContext, leadId: string, userEmail?: string) {
  return withAuthTx(ctx, async tx => {
    const tzRow = await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { timezone: true } });
    const firmTz = tzRow?.timezone || "Asia/Kolkata";
    const today = getTodayInTimezone(firmTz);

        // Resolve real DB user ID
        let realLeadId = leadId;
        if (userEmail) {
          const dbUser = await tx.user.findUnique({
            where: {
              email: userEmail
            },
            select: {
              id: true
            }
          });
          if (dbUser) realLeadId = dbUser.id;
        }

        // Find all projects this lead manages
        const ledProjects = await tx.project.findMany({
          where: {
            ...leadProjectScope(realLeadId),
            status: "active"
          },
          include: {
            staffMembers: {
              select: {
                userId: true
              }
            }
          }
        });
        if (ledProjects.length === 0) return [];
        const staffIdSet = new Set<string>();
        for (const p of ledProjects) {
          for (const s of p.staffMembers) {
            if (s.userId !== realLeadId) staffIdSet.add(s.userId);
          }
        }
        const staffIds = Array.from(staffIdSet);
        if (staffIds.length === 0) return [];
        const staff = await tx.user.findMany({
          where: {
            id: {
              in: staffIds
            },
            status: "active"
          },
          include: {
            attendanceSessions: {
              where: {
                date: today
              },
              include: {
                taskSegments: {
                  orderBy: {
                    startTime: "desc"
                  },
                  take: 10
                },
                breakRecords: {
                  orderBy: {
                    startTime: "desc"
                  },
                  take: 5
                }
              },
              take: 1
            },
            assignedTasks: {
              // Only tasks on the lead's own active projects, the same scope as taskCounts below: the row listed 3 tasks
              // of other teams while its open count said 0.
              where: { status: { notIn: [...CLOSED_TASK_STATUSES] }, projectId: { in: ledProjects.map((pr) => pr.id) } },
              // Summary fields only: the list needs what is open, not each full task record (ROLE-02).
              select: {
                id: true, title: true, status: true, dueDate: true, priority: true, projectId: true,
                project: {
                  select: {
                    id: true,
                    name: true
                  }
                }
              },
              orderBy: {
                dueDate: "asc"
              },
              take: 5
            },
            leaveRequests: {
              where: {
                status: "approved",
                startDate: { gte: `${new Date().getFullYear()}-01-01` }
              },
              // Dates and days only. Reasons (which can be medical) stay on the profile, where the lead approves leave (ROLE-02).
              select: { id: true, type: true, status: true, startDate: true, endDate: true, days: true }
            }
          },
          orderBy: {
            name: "asc"
          }
        });

        const firm = await tx.firm.findUnique({
          where: { id: ctx.firmId },
          select: { timezone: true, officeStartTime: true, annualLeaveQuota: true, workweekDays: true }
        });
        // counts only inside the lead's own scope (their projects), never a colleague's work for another team
        const counts = await taskCountsByUser(tx, ctx.firmId, (staff as any[]).map((u: any) => u.id), firmTz, ledProjects.map((pr) => pr.id));
        const annual = await annualSummaryForUsersTx(tx, ctx.firmId, (staff as any[]).map((u: any) => u.id));

        const staffWithProjects = (staff as any[]).map((s: any) => {
          const memberOfProjects = ledProjects.filter(p => p.staffMembers.some(m => m.userId === s.id)).map(p => ({
            id: p.id,
            name: p.name
          }));
          const todayApprovedLeave = s.leaveRequests?.find((l: any) => l.startDate <= today && l.endDate >= today) ?? null;
          const totalLeaveDaysThisYear = (s.leaveRequests || []).reduce((sum: number, l: any) => sum + (l.days || 0), 0);
          const leaveBalance = annual.get(s.id)?.left ?? 0;
          const annualQuota = annual.get(s.id)?.allowed ?? firm?.annualLeaveQuota ?? 21;

          // Same redaction as the other directory paths: never the password hash, and no colleague's cost rate.
          return redactDirectoryRow(ctx, {
            ...s,
            taskCounts: counts.get(s.id) ?? { open: 0, overdue: 0 },
            memberOfProjects,
            todayApprovedLeave,
            totalLeaveDaysThisYear,
            leaveBalance,
            annualQuota,
            firmPolicy: firm
          });
        });
        return staffWithProjects;
  });
}

/**
 * Get full staff profile for the detail view.
 */
export async function getStaffProfile(ctx: AuthContext, userId: string) {
  return withAuthTx(ctx, async tx => {
    // 1. Fetch user record strictly scoped to caller's firm
    const user = await tx.user.findFirst({
      where: {
        id: userId,
        firmId: ctx.firmId
      },
      include: {
        projectStaff: {
          include: {
            project: {
              select: {
                id: true,
                name: true,
                status: true,
                teamLeadId: true,
                stages: {
                  where: { isArchived: false },
                  select: { id: true, name: true, order: true, status: true },
                  orderBy: { order: "asc" },
                },
                tasks: {
                  where: { isArchived: false },
                  select: { id: true, title: true, status: true, dueDate: true, priority: true, assigneeId: true },
                  orderBy: { dueDate: "asc" },
                },
              }
            }
          }
        },
        projectsAsLead: {
          select: {
            id: true,
            name: true,
            status: true
          },
          where: {
            status: "active"
          }
        }
      }
    });

    if (!user) {
      throw Object.assign(new Error("Staff member not found"), { statusCode: 404 });
    }

    // 2. Role-based access control (never disclose inaccessible user existence)
    if (ctx.role === "staff" && userId !== ctx.userId) {
      throw Object.assign(new Error("Staff member not found"), { statusCode: 404 });
    }

    if (ctx.role === "team_lead" && userId !== ctx.userId) {
      const myMemberships = await tx.projectStaff.findMany({ where: activeMembership(ctx.userId), select: { projectId: true } });
      const myProjectIds = new Set(myMemberships.map((m: any) => m.projectId));
      const isInViewScope = user.projectStaff.some(
        (ps: any) => ps.project.status === "active" && (ps.project.teamLeadId === ctx.userId || myProjectIds.has(ps.project.id))
      );
      if (!isInViewScope) {
        throw Object.assign(new Error("Staff member not found"), { statusCode: 404 });
      }
    }

    // A Team Lead looking at SOMEONE ELSE only gets what belongs to projects they lead or are a member of: the person's other
    // projects (names, stages, every colleague's task titles), their tasks / activity on those, and the counts derived from them
    // stay out of the payload. Admin, Accounts and the person themselves are unchanged. (Existence is already hidden above.)
    let leadScopeIds: string[] | null = null;
    if (ctx.role === "team_lead" && userId !== ctx.userId) {
      const [mine, led] = await Promise.all([
        tx.projectStaff.findMany({ where: activeMembership(ctx.userId), select: { projectId: true } }),
        tx.project.findMany({ where: { firmId: ctx.firmId, teamLeadId: ctx.userId }, select: { id: true } }),
      ]);
      leadScopeIds = Array.from(new Set([...mine.map((m: any) => m.projectId as string), ...led.map((pr: any) => pr.id as string)]));
      const inScope = new Set(leadScopeIds);
      user.projectStaff = user.projectStaff.filter((ps: any) => inScope.has(ps.project.id));
      user.projectsAsLead = user.projectsAsLead.filter((pr: any) => inScope.has(pr.id));
    }
    // A Staff member or Team Lead opening THEIR OWN profile only gets projects they currently belong to (ACTIVE membership). A project they were
    // removed from is not listed, and with it go its project-wide task list (titles, assignees); the tasks still assigned to them stay in
    // `tasks` below, which is keyed by assignee. Admin / Accounts keep the full membership history (their view of a person).
    if (userId === ctx.userId && (ctx.role === "staff" || ctx.role === "team_lead")) {
      user.projectStaff = user.projectStaff.filter((ps: any) => ps.status === "active");
    }
    const scopeIds = leadScopeIds;
    const taskProjectScope = scopeIds ? { projectId: { in: scopeIds } } : {};

    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

    const [attendanceRaw, tasks, recentLogs] = await Promise.all([
      // Full historical year attendance for calendar month navigation
      tx.attendanceSession.findMany({
        where: {
          userId,
          date: {
            gte: oneYearAgo.toISOString().slice(0, 10)
          }
        },
        include: {
          taskSegments: true,
          breakRecords: true
        },
        orderBy: {
          date: "desc"
        },
        take: 400
      }),
      // All active tasks assigned to this user (both open and done for tabs filtering)
      tx.task.findMany({
        where: {
          firmId: ctx.firmId,
          assigneeId: userId,
          isArchived: false,
          status: { not: "cancelled" },
          ...taskProjectScope,
        },
        include: {
          project: {
            select: {
              id: true,
              name: true
            }
          },
          stage: {
            select: {
              id: true,
              name: true,
              order: true,
            }
          }
        },
        orderBy: [{
          priority: "desc"
        }, {
          dueDate: "asc"
        }],
        take: 200
      }),
      // All activity logs across the historical period
      tx.activityLog.findMany({
        where: {
          userId,
          ...(scopeIds ? { OR: [{ projectId: null }, { projectId: { in: scopeIds } }] } : {}),
        },
        include: {
          project: {
            select: {
              id: true,
              name: true
            }
          }
        },
        orderBy: {
          createdAt: "desc"
        },
        take: 300
      })
    ]);
    // Approved accidental-checkout corrections are a ledger on top of the stored totals (the stored record is never edited).
    const attendance = await withEffectiveMinutesTx(tx, ctx.firmId, attendanceRaw);

    // Task and leave stats
    const [totalDone, totalPending, allLeaveRequests, firm] = await Promise.all([
      tx.task.count({
        where: {
          firmId: ctx.firmId,
          assigneeId: userId,
          isArchived: false,
          status: { in: [...COMPLETED_TASK_STATUSES] },
          ...taskProjectScope,
        }
      }),
      tx.task.count({
        where: {
          firmId: ctx.firmId,
          assigneeId: userId,
          isArchived: false,
          status: { notIn: [...CLOSED_TASK_STATUSES] },
          ...taskProjectScope,
        }
      }),
      tx.leaveRequest.findMany({
        where: {
          userId
        },
        orderBy: {
          startDate: "desc"
        }
      }),
      tx.firm.findUnique({
        where: { id: user?.firmId || ctx.firmId },
        select: { annualLeaveQuota: true, workweekDays: true, officeStartTime: true, timezone: true }
      })
    ]);

    // "today", the 30-day window and the leave year are the FIRM's calendar days (attendance sessions are keyed by firm-local
    // date), not the UTC day: between 00:00 and 05:30 IST the UTC date is still yesterday and today's session was missed.
    const today = getTodayInTimezone(firm?.timezone || "Asia/Kolkata");
    const thirtyDaysAgoKey = addDaysToKey(today, -30);

    // Calculate attendance stats (using last 30 days)
    const thirtyDaysSessions = attendance.filter(a => a.date >= thirtyDaysAgoKey);
    const presentDays = thirtyDaysSessions.filter(a => a.checkOutTime).length;
    const totalWorkMinutes = thirtyDaysSessions.reduce((s, a) => s + a.effectiveWorkMinutes, 0);
    const avgDailyMinutes = presentDays > 0 ? Math.round(totalWorkMinutes / presentDays) : 0;

    const approvedLeaves = allLeaveRequests.filter(l => l.status === "approved" && l.startDate >= `${today.slice(0, 4)}-01-01`);
    const totalLeaveDaysThisYear = approvedLeaves.reduce((sum, l) => sum + l.days, 0);
    const annualRow = (await annualSummaryForUsersTx(tx, user?.firmId || ctx.firmId, [userId])).get(userId);
    const annualQuota = annualRow?.allowed ?? firm?.annualLeaveQuota ?? 21;
    const leaveBalance = annualRow?.left ?? 0;


    // D6: Accounts see a colleague's attendance SUMMARY only (never task segments, breaks or the current task).
    const redactAttendance = (a: any) =>
      ctx.role === "accounts" && userId !== ctx.userId
        ? { ...a, taskSegments: [], breakRecords: [], currentTaskId: null, currentProjectId: null, flaggedReason: null, resolutionNote: null }
        : a;
    // Team Lead viewing someone else: task segments and the current task/project that point outside their own projects are dropped.
    const scopeAttendance = (a: any) => {
      if (!scopeIds) return a;
      const inScope = new Set(scopeIds);
      const segments = (a.taskSegments ?? []).filter((sg: any) => inScope.has(sg.projectId));
      const projectHidden = a.currentProjectId && !inScope.has(a.currentProjectId);
      return { ...a, taskSegments: segments, ...(projectHidden ? { currentProjectId: null, currentTaskId: null } : {}) };
    };
    const visibleAttendance = attendance.map(redactAttendance).map(scopeAttendance);
    const { passwordHash: _hash, ...safeUser } = user as any;
    void _hash;
    // An hourly cost rate is firm finance data: Admin only, not even the person's own rate (ROLE-04).
    if (ctx.role !== "admin") delete safeUser.costRatePerHour;
    if (ctx.role !== "admin" && safeUser.id !== ctx.userId) delete safeUser.crmAccess;
    delete safeUser.sessionVersion;

    return {
      user: safeUser,
      // Personal and employment details; date of birth and emergency contact only for Admin and the person themselves.
      profile: await getProfileTx(tx, ctx, userId),
      attendance: visibleAttendance,
      todaySession: visibleAttendance.find((a: any) => a.date === today) ?? null,
      tasks,
      recentLogs,
      approvedLeaves,
      allLeaveRequests,
      firmPolicy: firm,
      stats: {
        presentDays,
        totalWorkMinutes,
        avgDailyMinutes,
        totalDone,
        totalPending,
        totalLeaveDaysThisYear,
        annualQuota,
        leaveBalance
      }
    };
  });
}


