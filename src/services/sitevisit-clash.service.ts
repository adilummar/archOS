/**
 * Site visit clash check (read-only, WARN only: it never blocks scheduling).
 *
 * For one project and one day, tells the person scheduling a site visit which project members are
 *  - on leave that day (approved, or still pending),
 *  - have a task submission due that day (an open task whose due date falls on that firm-local day),
 *  - already booked in another scheduled meeting or site visit that day.
 *
 * Only people who may schedule a visit on the project can ask (Admin; the project's Team Lead). Leave reasons are never returned, and a
 * booking on a project the caller cannot see comes back without its title.
 */
import type { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { leadProjectScope } from "@/lib/lead-scope";
import { localTimeToUtc } from "@/lib/timezone";
import { httpError } from "./event.service";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OPEN_TASK_EXCLUDED = ["approved", "done", "cancelled"];

export interface ClashBooking { kind: "meeting" | "siteVisit"; time: string; durationMinutes: number; title: string | null }
export interface ClashPerson { userId: string; name: string; leave: "approved" | "pending" | null; deadlines: number; bookings: ClashBooking[] }
export interface SiteVisitClashes { date: string; people: ClashPerson[] }

function nextDay(date: string): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function getSiteVisitClashes(ctx: AuthContext, projectId: string, opts: { date?: string | null; excludeId?: string | null }): Promise<SiteVisitClashes> {
  const date = opts.date ?? "";
  if (!DATE_RE.test(date) || isNaN(new Date(date + "T00:00:00Z").getTime())) throw httpError("Invalid date (expected YYYY-MM-DD)", 422);
  const isAdmin = ctx.role === "admin" || ctx.role === "super_admin";
  if (!isAdmin && ctx.role !== "team_lead") throw httpError("Forbidden", 403);

  return withAuthTx(ctx, async (tx) => {
    const project = await tx.project.findFirst({
      where: { id: projectId, firmId: ctx.firmId, ...(isAdmin ? {} : leadProjectScope(ctx.userId)) },
      select: { id: true, teamLeadId: true, staffMembers: { where: { status: "active" }, select: { userId: true } } },
    });
    if (!project) throw httpError("Project not found", 404);

    const ids = Array.from(new Set([...(project.teamLeadId ? [project.teamLeadId] : []), ...project.staffMembers.map((m) => m.userId)]));
    if (ids.length === 0) return { date, people: [] };

    const firm = await tx.firm.findUnique({ where: { id: ctx.firmId }, select: { timezone: true } });
    const tz = firm?.timezone || "Asia/Kolkata";
    const dayStart = localTimeToUtc(date, "00:00", tz);
    const dayEnd = localTimeToUtc(nextDay(date), "00:00", tz);

    const [users, leaves, tasks, meetingRows, visitRows, visibleProjects] = await Promise.all([
      tx.user.findMany({ where: { id: { in: ids }, firmId: ctx.firmId, status: "active" }, select: { id: true, name: true } }),
      tx.leaveRequest.findMany({
        where: { firmId: ctx.firmId, userId: { in: ids }, status: { in: ["approved", "pending"] }, startDate: { lte: date }, endDate: { gte: date } },
        select: { userId: true, status: true },
      }),
      tx.task.findMany({
        where: { firmId: ctx.firmId, assigneeId: { in: ids }, dueDate: { gte: dayStart, lt: dayEnd }, status: { notIn: OPEN_TASK_EXCLUDED } },
        select: { assigneeId: true },
      }),
      tx.meetingAttendee.findMany({
        where: { userId: { in: ids }, meeting: { firmId: ctx.firmId, date, status: "scheduled" } },
        select: { userId: true, meeting: { select: { projectId: true, title: true, time: true, durationMinutes: true } } },
      }),
      tx.siteVisitAttendee.findMany({
        where: { userId: { in: ids }, siteVisit: { firmId: ctx.firmId, date, status: "scheduled", ...(opts.excludeId ? { id: { not: opts.excludeId } } : {}) } },
        select: { userId: true, siteVisit: { select: { projectId: true, purpose: true, time: true, durationMinutes: true } } },
      }),
      isAdmin ? Promise.resolve(null) : tx.project.findMany({ where: { firmId: ctx.firmId, ...leadProjectScope(ctx.userId) }, select: { id: true } }),
    ]);

    const canSee = (pid: string) => visibleProjects === null || visibleProjects.some((p) => p.id === pid);
    return {
      date,
      people: users
        .map((u) => {
          const lv = leaves.filter((l) => l.userId === u.id);
          const bookings: ClashBooking[] = [
            ...meetingRows.filter((m) => m.userId === u.id).map((m) => ({ kind: "meeting" as const, time: m.meeting.time, durationMinutes: m.meeting.durationMinutes, title: canSee(m.meeting.projectId) ? m.meeting.title : null })),
            ...visitRows.filter((v) => v.userId === u.id).map((v) => ({ kind: "siteVisit" as const, time: v.siteVisit.time, durationMinutes: v.siteVisit.durationMinutes, title: canSee(v.siteVisit.projectId) ? v.siteVisit.purpose : null })),
          ].sort((a, b) => a.time.localeCompare(b.time));
          return {
            userId: u.id,
            name: u.name,
            leave: lv.some((l) => l.status === "approved") ? "approved" as const : lv.length ? "pending" as const : null,
            deadlines: tasks.filter((t) => t.assigneeId === u.id).length,
            bookings,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}
