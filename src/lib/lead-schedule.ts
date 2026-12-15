/**
 * Team Lead "Schedule" tab — pure logic. Input is data the caller already loaded through the existing role-scoped endpoints (meetings and
 * site visits of the lead's projects, leave requests the lead may see, firm holidays); nothing here fetches or widens access.
 *
 *   needs action : a SCHEDULED meeting / visit whose start has passed (it must be marked held or cancelled)
 *   upcoming     : a SCHEDULED meeting / visit starting from now to `withinDays` ahead, soonest first
 *   team leave   : APPROVED leave of other people that has not ended and starts within `withinDays` (today included)
 *   holidays     : firm holidays from today to `withinDays` ahead
 */
export interface ScheduleEventInput {
  id: string; projectId: string; projectName?: string | null; title?: string; purpose?: string;
  date: string; time: string; startsAt: string; status: string;
}
export interface ScheduleEvent { id: string; kind: "meeting" | "siteVisit"; projectId: string; projectName: string | null; title: string; date: string; time: string; startsAt: string }

const toEvent = (e: ScheduleEventInput, kind: ScheduleEvent["kind"]): ScheduleEvent => ({
  id: e.id, kind, projectId: e.projectId, projectName: e.projectName ?? null, title: (e.title ?? e.purpose ?? "").toString(), date: e.date, time: e.time, startsAt: e.startsAt,
});

export function addDaysStr(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/** Scheduled events split into "start has passed" and "starts within the window", each sorted by start time. */
export function splitEvents(events: ReadonlyArray<{ kind: ScheduleEvent["kind"]; e: ScheduleEventInput }>, nowMs: number, withinDays: number): { needsAction: ScheduleEvent[]; upcoming: ScheduleEvent[] } {
  const horizon = nowMs + withinDays * 86_400_000;
  const scheduled = events.filter(({ e }) => e.status === "scheduled").map(({ kind, e }) => ({ ev: toEvent(e, kind), at: new Date(e.startsAt).getTime() })).filter((x) => !Number.isNaN(x.at));
  const byTime = (a: { at: number }, b: { at: number }) => a.at - b.at;
  return {
    needsAction: scheduled.filter((x) => x.at < nowMs).sort(byTime).map((x) => x.ev),
    upcoming: scheduled.filter((x) => x.at >= nowMs && x.at <= horizon).sort(byTime).map((x) => x.ev),
  };
}

export interface LeaveInput { id: string; userId?: string; type: string; startDate: string; endDate: string; status: string; user?: { name?: string } | null }
export interface TeamLeave { id: string; userName: string; type: string; startDate: string; endDate: string; now: boolean }

/** Approved leave of OTHER people that has not ended and starts within the window. */
export function teamLeave(leave: readonly LeaveInput[], meId: string, today: string, withinDays: number): TeamLeave[] {
  const last = addDaysStr(today, withinDays);
  return leave
    .filter((l) => l.status === "approved" && l.userId !== meId && l.endDate >= today && l.startDate <= last)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.user?.name ?? "").localeCompare(b.user?.name ?? ""))
    .map((l) => ({ id: l.id, userName: l.user?.name ?? "Team member", type: l.type, startDate: l.startDate, endDate: l.endDate, now: l.startDate <= today }));
}

/** Firm holidays from today to the end of the window, soonest first. */
export function holidaysAhead(holidays: ReadonlyArray<{ name: string; date: string }>, today: string, withinDays: number): Array<{ name: string; date: string }> {
  const last = addDaysStr(today, withinDays);
  return holidays.filter((h) => h.date >= today && h.date <= last).sort((a, b) => a.date.localeCompare(b.date));
}

/** Groups events by their local date (the server-provided `date`), keeping order. */
export function groupByDate<T extends { date: string }>(items: readonly T[]): Array<{ date: string; items: T[] }> {
  const out: Array<{ date: string; items: T[] }> = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && last.date === it.date) last.items.push(it); else out.push({ date: it.date, items: [it] });
  }
  return out;
}
