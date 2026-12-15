"use client";

/**
 * StaffCalendar: the Staff dashboard calendar, week or month. Shows the person's OWN tasks (by due date), meetings and site visits they are
 * invited to, their own leave and the firm holidays. Everything is loaded through the existing role-scoped endpoints and shaped by the pure
 * logic in src/lib/staff-calendar.ts; nothing is invented and a kind whose feature is off simply does not appear.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useTasks } from "@/hooks/useTasks";
import { useEvents } from "@/hooks/useEvents";
import { useLeaveRequests } from "@/hooks/useLeave";
import { useHolidays } from "@/hooks/useHolidays";
import { getTodayInTimezone } from "@/lib/timezone";
import { buildCalendar, monthGrid, weekDates, shiftAnchor, visibleRange, rangeTitle, summarize, type CalItem, type CalKind, type CalView, type CalLeave } from "@/lib/staff-calendar";

const TaskDrawer = dynamic(() => import("@/components/drawers/TaskDrawer").then((m) => m.TaskDrawer), { ssr: false });

const KIND_COLOR: Record<CalKind, string> = { task: "#FFC38A", meeting: "#7DD3FC", siteVisit: "#6FDC95", leave: "#B9A4F5", holiday: "#8C877D" };
const KIND_LABEL: Record<CalKind, string> = { task: "Task due", meeting: "Meeting", siteVisit: "Site visit", leave: "Leave", holiday: "Holiday" };
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayNum = (d: string) => Number(d.slice(8));
const longDay = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const chipColor = (it: CalItem) => (it.tone === "overdue" ? "#FF9A8F" : KIND_COLOR[it.kind]);

const segBtn = (on: boolean): React.CSSProperties => ({
  padding: "5px 12px", fontSize: 12, borderRadius: 6, cursor: "pointer", border: "1px solid " + (on ? "#2F6B4F" : "#2B2B2B"),
  background: on ? "#16241C" : "transparent", color: on ? "#9FE8B5" : "#CFCAC4",
});
const navBtn: React.CSSProperties = { display: "inline-grid", placeItems: "center", width: 30, height: 30, borderRadius: 6, border: "1px solid #2B2B2B", background: "transparent", color: "#CFCAC4", cursor: "pointer" };

export function StaffCalendar({ firmSlug, className }: { firmSlug: string; className?: string }) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id ?? "";
  const tz = firm?.timezone || "Asia/Kolkata";
  const meId = user?.id ?? "";
  const flags = firm?.enabledFeatures ?? [];
  const meetingsOn = flags.includes("MEETINGS"), visitsOn = flags.includes("SITE_REPORTS"), leaveOn = flags.includes("STAFF"), tasksOn = flags.includes("TASKS");

  const today = useMemo(() => getTodayInTimezone(tz), [tz]);
  const [view, setView] = useState<CalView>("month");
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState(today);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);

  const { data: rawTasks } = useTasks(firmId, { enabled: tasksOn && !!firmId });
  const { data: meetings } = useEvents("meeting", firmId, undefined, meetingsOn);
  const { data: visits } = useEvents("siteVisit", firmId, undefined, visitsOn);
  const { data: leaveData } = useLeaveRequests(leaveOn ? firmId : "");
  const { data: holidayData } = useHolidays(firmId);

  const range = useMemo(() => visibleRange(anchor, view), [anchor, view]);
  const items = useMemo(
    () =>
      buildCalendar({
        meId, tz, today, ...range,
        tasks: tasksOn
          ? ((rawTasks ?? []) as unknown as Array<{ id: string; title: string; status: string; dueDate?: string | null; projectId?: string | null; assigneeId?: string | null; project?: { id: string; name: string } | null }>).map((t) => ({
              id: t.id, title: t.title, status: t.status, dueDate: t.dueDate ?? null, assigneeId: t.assigneeId ?? null,
              projectId: t.projectId ?? t.project?.id ?? null, projectName: t.project?.name ?? null,
            }))
          : [],
        meetings: meetingsOn ? meetings ?? [] : null,
        visits: visitsOn ? visits ?? [] : null,
        leave: leaveOn ? ((leaveData ?? []) as unknown as CalLeave[]) : null,
        holidays: holidayData?.holidays ?? null,
      }),
    [meId, tz, today, range, rawTasks, tasksOn, meetings, visits, meetingsOn, visitsOn, leaveOn, leaveData, holidayData]
  );
  const sum = useMemo(() => summarize([...items.values()].flat()), [items]);
  const rows = view === "month" ? monthGrid(anchor) : [weekDates(anchor)];
  const monthOf = anchor.slice(0, 7);
  const dayItems = items.get(selected) ?? [];
  const legend = (["task", "meeting", "siteVisit", "leave", "holiday"] as CalKind[]).filter((k) => (k === "task" ? tasksOn : k === "meeting" ? meetingsOn : k === "siteVisit" ? visitsOn : k === "leave" ? leaveOn : true));

  const go = (dir: -1 | 1) => { const a = shiftAnchor(anchor, view, dir); setAnchor(a); setSelected(a); };
  const goToday = () => { setAnchor(today); setSelected(today); };
  const switchView = (v: CalView) => { setView(v); setAnchor(selected); };
  const summaryLine = [
    sum.tasks ? `${sum.tasks} task${sum.tasks === 1 ? "" : "s"} due` : null,
    meetingsOn && sum.meetings ? `${sum.meetings} meeting${sum.meetings === 1 ? "" : "s"}` : null,
    visitsOn && sum.visits ? `${sum.visits} site visit${sum.visits === 1 ? "" : "s"}` : null,
    sum.overdue ? `${sum.overdue} overdue` : null,
  ].filter(Boolean).join(" · ") || "Nothing scheduled in this period";

  const itemEl = (it: CalItem, full: boolean) => {
    const body = (
      <>
        <span style={{ width: 6, height: 6, borderRadius: "50%", background: chipColor(it), flex: "none", marginTop: full ? 6 : 0 }} />
        <span style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column" }}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: full ? "normal" : "nowrap", textDecoration: it.tone === "done" ? "line-through" : "none", color: it.tone === "done" ? "#8C877D" : it.tone === "overdue" ? "#FFB3AA" : "#E8E5E1" }}>
            {it.time ? `${it.time} · ` : ""}{it.title}
          </span>
          {full && (it.sub || it.kind !== "task") && <span style={{ fontSize: 11, color: "#8C877D" }}>{KIND_LABEL[it.kind]}{it.sub ? ` · ${it.sub}` : ""}{it.tone === "overdue" ? " · overdue" : ""}</span>}
        </span>
      </>
    );
    const common: React.CSSProperties = { display: "flex", gap: 6, alignItems: full ? "flex-start" : "center", fontSize: full ? 13 : 11, lineHeight: 1.25, textDecoration: "none", color: "inherit", background: "transparent", border: 0, padding: full ? "6px 0" : "1px 0", textAlign: "left", cursor: it.kind === "holiday" || it.kind === "leave" ? "default" : "pointer", width: "100%" };
    if (it.kind === "task" && it.refId) return <button key={it.key} type="button" style={common} onClick={() => setOpenTaskId(it.refId)}>{body}</button>;
    if ((it.kind === "meeting" || it.kind === "siteVisit") && it.projectId) return <Link key={it.key} href={`/${firmSlug}/projects/${it.projectId}?tab=${it.kind === "meeting" ? "meetings" : "site-visits"}`} style={common}>{body}</Link>;
    return <div key={it.key} style={common}>{body}</div>;
  };

  return (
    <article className={`t ${className ?? ""}`} data-testid="staff-calendar" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: 15, color: "#F3F1EE" }}>Calendar</div>
          <div className="s" data-testid="staff-calendar-summary" style={{ marginTop: 2 }}>{summaryLine}</div>
        </div>
        <div className="m-cal-nav" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" style={navBtn} aria-label={view === "month" ? "Previous month" : "Previous week"} onClick={() => go(-1)}><ChevronLeft size={16} /></button>
          <span data-testid="staff-calendar-title" style={{ minWidth: 130, textAlign: "center", fontSize: 13, color: "#F3F1EE" }}>{rangeTitle(anchor, view)}</span>
          <button type="button" style={navBtn} aria-label={view === "month" ? "Next month" : "Next week"} onClick={() => go(1)}><ChevronRight size={16} /></button>
          <button type="button" style={segBtn(false)} onClick={goToday}>Today</button>
          <span style={{ width: 1, height: 20, background: "#2B2B2B" }} />
          <button type="button" style={segBtn(view === "week")} aria-pressed={view === "week"} onClick={() => switchView("week")}>Week</button>
          <button type="button" style={segBtn(view === "month")} aria-pressed={view === "month"} onClick={() => switchView("month")}>Month</button>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
        <div style={{ flex: "3 1 520px", minWidth: 0 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 3, marginBottom: 3 }}>
            {DOW.map((d) => <div key={d} className="s" style={{ textAlign: "center", fontSize: 11 }}>{d}</div>)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {rows.map((week) => (
              <div key={week[0]} style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 3 }}>
                {week.map((d) => {
                  const list = items.get(d) ?? [];
                  const isToday = d === today, isSel = d === selected, outside = view === "month" && d.slice(0, 7) !== monthOf;
                  const max = view === "week" ? 6 : 2;
                  return (
                    <div
                      key={d} className="m-cal-day" role="button" tabIndex={0} data-testid={`cal-day-${d}`} aria-label={`${longDay(d)}, ${list.length} item${list.length === 1 ? "" : "s"}`} aria-pressed={isSel}
                      onClick={() => setSelected(d)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(d); } }}
                      style={{ minHeight: view === "week" ? 112 : 54, padding: "4px 6px", borderRadius: 6, cursor: "pointer", overflow: "hidden", opacity: outside ? 0.45 : 1,
                        background: isSel ? "rgba(111,220,149,0.08)" : "rgba(255,255,255,0.03)", border: "1px solid " + (isSel ? "#2F6B4F" : isToday ? "#4f9a72" : "rgba(255,255,255,0.06)") }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 1 }}>
                        <span style={{ fontSize: 12, fontWeight: isToday ? 700 : 500, color: isToday ? "#9FE8B5" : "#CFCAC4" }}>{dayNum(d)}</span>
                        {list.length > 0 && <span style={{ fontSize: 10, color: "#8C877D" }}>{list.length}</span>}
                      </div>
                      {list.slice(0, max).map((it) => (
                        <div key={it.key} style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 11, lineHeight: 1.3, color: it.tone === "done" ? "#8C877D" : "#E8E5E1" }}>
                          <span style={{ width: 6, height: 6, borderRadius: "50%", background: chipColor(it), flex: "none" }} />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: it.tone === "done" ? "line-through" : "none" }}>{it.title}</span>
                        </div>
                      ))}
                      {list.length > max && <div style={{ fontSize: 10, color: "#8C877D", marginTop: 2 }}>+{list.length - max} more</div>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 8 }}>
            {legend.map((k) => (
              <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: "#8C877D" }}>
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: KIND_COLOR[k] }} />{KIND_LABEL[k]}
              </span>
            ))}
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: "#8C877D" }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: "#FF9A8F" }} />Overdue</span>
          </div>
        </div>

        <div style={{ flex: "1 1 200px", minWidth: 0, borderLeft: "1px solid rgba(255,255,255,0.08)", paddingLeft: 12 }} data-testid="staff-calendar-agenda">
          <div style={{ fontSize: 13, color: "#F3F1EE" }}>{longDay(selected)}{selected === today ? " · today" : ""}</div>
          <div className="s" style={{ marginTop: 2, marginBottom: 6 }}>{dayItems.length === 0 ? "Nothing on this day" : `${dayItems.length} item${dayItems.length === 1 ? "" : "s"}`}</div>
          <div style={{ display: "flex", flexDirection: "column" }}>{dayItems.map((it) => itemEl(it, true))}</div>
        </div>
      </div>

      {openTaskId && <TaskDrawer taskId={openTaskId} onClose={() => setOpenTaskId(null)} />}
    </article>
  );
}
