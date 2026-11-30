/**
 * Staff dashboard calendar: pure logic. Input is data the caller already loaded through the existing role-scoped endpoints (the person's own
 * tasks, meetings and site visits, own leave, firm holidays); nothing here fetches or widens access.
 *
 *   task       : an own task with a due date (cancelled never shown; done ones shown muted; open and past due = "overdue")
 *   meeting /
 *   siteVisit  : only ones the person is INVITED to; cancelled never shown; held = "done"; still scheduled and past = "overdue"
 *   leave      : the person's OWN approved or pending leave, expanded over every day of the range it covers
 *   holiday    : firm holidays (a recurring one repeats on the same month and day every year)
 * All dates are YYYY-MM-DD strings in the firm's time zone; weeks start on Monday.
 */
import { getDateInTimezone } from "./timezone";

export type CalKind = "task" | "meeting" | "siteVisit" | "leave" | "holiday";
export type CalTone = "normal" | "overdue" | "done" | "pending";
export interface CalItem { key: string; kind: CalKind; date: string; title: string; sub: string | null; time: string | null; tone: CalTone; refId: string | null; projectId: string | null }
export type CalView = "week" | "month";

export interface CalTask { id: string; title: string; status: string; dueDate?: string | null; projectId?: string | null; projectName?: string | null; assigneeId?: string | null }
export interface CalEvent { id: string; projectId: string; projectName?: string | null; title?: string; purpose?: string; date: string; time: string; status: string; attendees?: Array<{ userId: string }> }
export interface CalLeave { id: string; userId?: string; type: string; startDate: string; endDate: string; status: string }
export interface CalHoliday { name: string; date: string; isRecurring?: boolean }

const DONE = ["completed", "done", "approved"];

const utc = (d: string) => { const [y, m, day] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, day)); };
const fmt = (dt: Date) => dt.toISOString().slice(0, 10);

export function addDays(d: string, n: number): string { const dt = utc(d); dt.setUTCDate(dt.getUTCDate() + n); return fmt(dt); }
/** Monday of the week that contains `d`. */
export function weekStart(d: string): string { const dow = (utc(d).getUTCDay() + 6) % 7; return addDays(d, -dow); }
export function weekDates(anchor: string): string[] { const s = weekStart(anchor); return Array.from({ length: 7 }, (_, i) => addDays(s, i)); }
/** The weeks (Mon..Sun) that cover the month of `anchor`; 5 or 6 rows. */
export function monthGrid(anchor: string): string[][] {
  const first = `${anchor.slice(0, 7)}-01`;
  const last = fmt(new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), 0)));
  const rows: string[][] = [];
  for (let s = weekStart(first); s <= last; s = addDays(s, 7)) rows.push(weekDates(s));
  return rows;
}
/** Previous / next week or month (a month step lands on the 1st so a short month can never overflow). */
export function shiftAnchor(anchor: string, view: CalView, dir: -1 | 1): string {
  if (view === "week") return addDays(anchor, dir * 7);
  const y = Number(anchor.slice(0, 4)), m = Number(anchor.slice(5, 7)) - 1 + dir;
  return fmt(new Date(Date.UTC(y, m, 1)));
}
/** First and last date shown for the view (the month view includes the leading / trailing days of the neighbouring months). */
export function visibleRange(anchor: string, view: CalView): { from: string; to: string } {
  if (view === "week") { const w = weekDates(anchor); return { from: w[0], to: w[6] }; }
  const g = monthGrid(anchor); return { from: g[0][0], to: g[g.length - 1][6] };
}
export function rangeTitle(anchor: string, view: CalView): string {
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  if (view === "month") return `${MONTHS[Number(anchor.slice(5, 7)) - 1]} ${anchor.slice(0, 4)}`;
  const w = weekDates(anchor), a = utc(w[0]), b = utc(w[6]);
  const mon = (dt: Date) => MONTHS[dt.getUTCMonth()].slice(0, 3);
  return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()} – ${b.getUTCDate()} ${mon(b)} ${b.getUTCFullYear()}` : `${a.getUTCDate()} ${mon(a)} – ${b.getUTCDate()} ${mon(b)} ${b.getUTCFullYear()}`;
}

export interface CalendarInput {
  meId: string; tz: string; today: string; from: string; to: string;
  tasks?: readonly CalTask[]; meetings?: readonly CalEvent[] | null; visits?: readonly CalEvent[] | null;
  leave?: readonly CalLeave[] | null; holidays?: readonly CalHoliday[] | null;
}

const ORDER: Record<CalKind, number> = { holiday: 0, leave: 1, meeting: 2, siteVisit: 3, task: 4 };

/** date -> items for every day in [from, to], each day sorted: holiday, leave, meetings and visits by time, then tasks (overdue first). */
export function buildCalendar(input: CalendarInput): Map<string, CalItem[]> {
  const { meId, tz, today, from, to } = input;
  const out = new Map<string, CalItem[]>();
  const put = (it: CalItem) => { if (it.date < from || it.date > to) return; const l = out.get(it.date); if (l) l.push(it); else out.set(it.date, [it]); };

  for (const t of input.tasks ?? []) {
    if (t.assigneeId !== undefined && t.assigneeId !== null && t.assigneeId !== meId) continue; // own tasks only
    if (!t.dueDate || t.status === "cancelled") continue;
    const date = getDateInTimezone(t.dueDate, tz);
    if (!date) continue;
    const done = DONE.includes(t.status);
    put({ key: `task:${t.id}`, kind: "task", date, title: t.title, sub: t.projectName ?? null, time: null, tone: done ? "done" : date < today ? "overdue" : "normal", refId: t.id, projectId: t.projectId ?? null });
  }
  for (const [kind, list] of [["meeting", input.meetings], ["siteVisit", input.visits]] as const) {
    for (const e of list ?? []) {
      if (e.status === "cancelled" || !(e.attendees ?? []).some((a) => a.userId === meId)) continue; // invited only
      put({ key: `${kind}:${e.id}`, kind, date: e.date, title: (e.title ?? e.purpose ?? "").toString() || (kind === "meeting" ? "Meeting" : "Site visit"), sub: e.projectName ?? null, time: e.time ?? null, tone: e.status === "held" ? "done" : e.date < today ? "overdue" : "normal", refId: e.id, projectId: e.projectId });
    }
  }
  for (const l of input.leave ?? []) {
    if (l.userId !== meId || (l.status !== "approved" && l.status !== "pending")) continue; // own leave only
    const s = l.startDate > from ? l.startDate : from, e = l.endDate < to ? l.endDate : to;
    for (let d = s; d <= e; d = addDays(d, 1)) put({ key: `leave:${l.id}:${d}`, kind: "leave", date: d, title: l.status === "pending" ? "Leave (pending)" : "On leave", sub: l.type, time: null, tone: l.status === "pending" ? "pending" : "normal", refId: l.id, projectId: null });
  }
  for (const h of input.holidays ?? []) {
    if (h.isRecurring) {
      for (let d = from; d <= to; d = addDays(d, 1)) if (d.slice(5) === h.date.slice(5)) put({ key: `holiday:${h.name}:${d}`, kind: "holiday", date: d, title: h.name, sub: null, time: null, tone: "normal", refId: null, projectId: null });
    } else put({ key: `holiday:${h.name}:${h.date}`, kind: "holiday", date: h.date, title: h.name, sub: null, time: null, tone: "normal", refId: null, projectId: null });
  }
  for (const [, list] of out) {
    list.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.time ?? "").localeCompare(b.time ?? "") || (a.tone === "overdue" ? -1 : 0) - (b.tone === "overdue" ? -1 : 0) || a.title.localeCompare(b.title));
  }
  return out;
}

/** Counts for the header line of the visible range ("5 tasks due · 2 meetings · 1 site visit"). */
export function summarize(items: Iterable<CalItem>): { tasks: number; meetings: number; visits: number; overdue: number } {
  let tasks = 0, meetings = 0, visits = 0, overdue = 0;
  for (const it of items) {
    if (it.kind === "task" && it.tone !== "done") tasks++;
    if (it.kind === "meeting" && it.tone !== "done") meetings++;
    if (it.kind === "siteVisit" && it.tone !== "done") visits++;
    if (it.tone === "overdue") overdue++;
  }
  return { tasks, meetings, visits, overdue };
}
