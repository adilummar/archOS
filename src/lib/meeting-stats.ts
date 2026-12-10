/**
 * Numbers for the project Meetings tab (meetings redesign step 2, docs/MEETINGS_PLAN.md). Pure functions over the meetings the
 * API returned, so they can be unit-tested (test_meeting_stats.ts).
 *
 * Time in meetings = each HELD meeting's actual time (timer start / end, step 4) where recorded, else its scheduled duration.
 * "% of planned" compares actual with scheduled time over the held meetings that were timed.
 */
import { addDays, endOfMonth, format, parseISO, startOfMonth, startOfWeek } from "date-fns";

export interface MeetingLike {
  status: "scheduled" | "held" | "cancelled";
  date: string; // YYYY-MM-DD, firm-local
  time: string; // HH:MM
  startsAt: string; // ISO instant
  durationMinutes: number;
  overdue: boolean;
  meetingTypeName?: string | null;
  attendees: Array<{ userId: string; name: string; attended: boolean | null }>;
  actualStartAt?: string | Date | null;
  actualEndAt?: string | Date | null;
}

/** Actual minutes from the timer, or null when the meeting was not timed. */
export function actualMinutesOf(m: Pick<MeetingLike, "actualStartAt" | "actualEndAt">): number | null {
  if (!m.actualStartAt || !m.actualEndAt) return null;
  return Math.round((new Date(m.actualEndAt).getTime() - new Date(m.actualStartAt).getTime()) / 60000);
}
/** Minutes a held meeting counts for: actual when timed, else scheduled. */
export const spentMinutes = (m: MeetingLike) => actualMinutesOf(m) ?? m.durationMinutes;

export interface Ranges { weekStart: string; weekEnd: string; monthStart: string; monthEnd: string }

/** Monday-to-Sunday week and calendar month around `today` (YYYY-MM-DD). */
export function rangesFor(today: string): Ranges {
  const t = parseISO(today);
  const ws = startOfWeek(t, { weekStartsOn: 1 });
  return { weekStart: format(ws, "yyyy-MM-dd"), weekEnd: format(addDays(ws, 6), "yyyy-MM-dd"), monthStart: format(startOfMonth(t), "yyyy-MM-dd"), monthEnd: format(endOfMonth(t), "yyyy-MM-dd") };
}

export const inRange = (d: string, from: string, to: string) => d >= from && d <= to;

export interface TimeBreakdown { label: string; minutes: number }
export interface MeetingStats {
  thisWeek: number; // not cancelled, dated this week
  thisMonth: number; // not cancelled, dated this month
  held: number;
  heldMinutes: number;
  avgHeldMinutes: number | null;
  scheduledThisWeekMinutes: number; // still scheduled, dated this week
  byType: TimeBreakdown[]; // held minutes per meeting type, largest first
  byPerson: TimeBreakdown[]; // held minutes per person who attended, largest first
  timed: number; // held meetings with actual times
  pctOfPlanned: number | null; // actual / scheduled over the timed held meetings, rounded %
}

function sortedBreakdown(map: Map<string, number>): TimeBreakdown[] {
  return Array.from(map, ([label, minutes]) => ({ label, minutes })).sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label));
}

export function meetingStats(meetings: MeetingLike[], today: string): MeetingStats {
  const r = rangesFor(today);
  const live = meetings.filter((m) => m.status !== "cancelled");
  const held = meetings.filter((m) => m.status === "held");
  const heldMinutes = held.reduce((s, m) => s + spentMinutes(m), 0);
  const timed = held.filter((m) => actualMinutesOf(m) !== null);
  const plannedTimed = timed.reduce((s, m) => s + m.durationMinutes, 0);
  const actualTimed = timed.reduce((s, m) => s + (actualMinutesOf(m) ?? 0), 0);
  const byType = new Map<string, number>();
  const byPerson = new Map<string, number>();
  for (const m of held) {
    const type = m.meetingTypeName || "No type";
    byType.set(type, (byType.get(type) ?? 0) + spentMinutes(m));
    for (const a of m.attendees) if (a.attended === true) byPerson.set(a.name, (byPerson.get(a.name) ?? 0) + spentMinutes(m));
  }
  return {
    thisWeek: live.filter((m) => inRange(m.date, r.weekStart, r.weekEnd)).length,
    thisMonth: live.filter((m) => inRange(m.date, r.monthStart, r.monthEnd)).length,
    held: held.length,
    heldMinutes,
    avgHeldMinutes: held.length ? Math.round(heldMinutes / held.length) : null,
    scheduledThisWeekMinutes: meetings.filter((m) => m.status === "scheduled" && inRange(m.date, r.weekStart, r.weekEnd)).reduce((s, m) => s + m.durationMinutes, 0),
    byType: sortedBreakdown(byType),
    byPerson: sortedBreakdown(byPerson),
    timed: timed.length,
    pctOfPlanned: plannedTimed ? Math.round((actualTimed / plannedTimed) * 100) : null,
  };
}

/** "3h 45m", "45m", "2h". */
export function hm(mins: number): string {
  const h = Math.floor(mins / 60), m = mins % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

/** "starts in 2h 15m" / "starts in 5 min" / "starts tomorrow" / "starts in 3 days" / "started 20 min ago". */
export function startsIn(startsAt: string, now: number): string {
  const mins = Math.round((new Date(startsAt).getTime() - now) / 60000);
  if (mins < 0) return mins > -60 ? `started ${-mins} min ago` : "already started";
  if (mins < 60) return `starts in ${Math.max(mins, 1)} min`;
  if (mins < 24 * 60) return `starts in ${hm(mins)}`;
  const days = Math.round(mins / (24 * 60));
  return days === 1 ? "starts tomorrow" : `starts in ${days} days`;
}

/** "10:00 – 11:00" (end wraps past midnight as "00:30"). */
export function timeRange(time: string, durationMinutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const end = (h * 60 + m + durationMinutes) % (24 * 60);
  return `${time} – ${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
}

/** Agenda lines as a short " · " summary without list numbers ("1. Site brief" -> "site brief"). */
export function agendaSummary(agenda: string | null | undefined, max = 4): string {
  if (!agenda) return "";
  const items = agenda.split(/\r?\n/).map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim()).filter(Boolean);
  const shown = items.slice(0, max).map((s, i) => (i === 0 ? s : s.charAt(0).toLowerCase() + s.slice(1)));
  return shown.join(" · ") + (items.length > max ? ` · +${items.length - max} more` : "");
}
