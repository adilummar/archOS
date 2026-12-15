"use client";
/**
 * MyWorkUpcoming — the lower blocks of the My Work panel: upcoming meetings / site visits where I am invited, my approved leave,
 * holidays, client revisions assigned to me, reviewer feedback on my tasks, and my own numbers. Everything comes from existing
 * role-scoped endpoints; a block whose feature flag is off, or that has no data, simply does not render.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useEvents } from "@/hooks/useEvents";
import { useLeaveRequests } from "@/hooks/useLeave";
import { useHolidays } from "@/hooks/useHolidays";
import { useMyClientRevisions } from "@/hooks/useClientRevisions";
import {
  upcomingEventsFor, upcomingApprovedLeave, upcomingHolidays, latestReviewFeedback,
  type MyWorkSummary, type MyWorkTask, type UpcomingEvent, type MyLeave,
} from "@/lib/my-work";

const C = { card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", warn: "#FF9A8F", amber: "#D9A15B", green: "#9FE8B5" };

export interface MyWorkUpcomingProps {
  firmId: string;
  meId: string;
  tz: string;
  today: string;
  flags: string[];
  tasks: MyWorkTask[];
  summary: MyWorkSummary;
  firmSlug: string;
  onOpenTask: (id: string) => void;
  /** Reports the upcoming meetings + visits so the project cards can show "next: ...". */
  onUpcomingEvents?: (events: UpcomingEvent[]) => void;
}

function Block({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  return (
    <section data-testid={testId} style={{ borderTop: `1px solid ${C.border}`, padding: "14px 16px" }}>
      <div className="staff-label-caps" style={{ color: C.muted, marginBottom: 10 }}>{title}</div>
      {children}
    </section>
  );
}

const fmtDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** The events hook result, reduced to "mine, scheduled, ahead". Exported for the panel's project cards. */
export function useMyUpcomingEvents(firmId: string, meId: string, flags: string[]): { events: UpcomingEvent[]; meetingsOn: boolean; visitsOn: boolean } {
  const meetingsOn = flags.includes("MEETINGS");
  const visitsOn = flags.includes("SITE_REPORTS");
  const { data: meetings } = useEvents("meeting", firmId, undefined, meetingsOn);
  const { data: visits } = useEvents("siteVisit", firmId, undefined, visitsOn);
  const [now] = useState(() => Date.now()); // fixed at open: the panel is short-lived
  const events = useMemo(() => {
    return [
      ...(meetingsOn && meetings ? upcomingEventsFor(meetings, "meeting", meId, now, 20) : []),
      ...(visitsOn && visits ? upcomingEventsFor(visits, "siteVisit", meId, now, 20) : []),
    ].sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  }, [meetings, visits, meId, meetingsOn, visitsOn, now]);
  return { events, meetingsOn, visitsOn };
}

export function MyWorkUpcoming({ firmId, meId, tz, today, flags, tasks, summary, firmSlug, onOpenTask, events }: MyWorkUpcomingProps & { events: UpcomingEvent[] }) {
  const leaveOn = flags.includes("STAFF");
  const tasksOn = flags.includes("TASKS");
  const { data: leaveData } = useLeaveRequests(firmId);
  const { data: holidayData } = useHolidays(firmId);
  const { data: revisions } = useMyClientRevisions(firmId, { enabled: tasksOn });

  const leave = useMemo(() => (leaveOn && leaveData ? upcomingApprovedLeave((leaveData as MyLeave[]).filter((l: MyLeave & { userId?: string }) => !l.userId || l.userId === meId), today, 3) : []), [leaveData, leaveOn, today, meId]);
  const holidays = useMemo(() => (holidayData?.holidays ? upcomingHolidays(holidayData.holidays, today, 3) : []), [holidayData, today]);
  const feedback = useMemo(() => latestReviewFeedback(tasks, 3), [tasks]);
  const openRevisions = (revisions?.current ?? []).filter((r) => r.isOpen);
  const when = (e: UpcomingEvent) => `${fmtDate(e.date)} · ${new Date(e.startsAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz })}`;

  return (
    <>
      {events.length > 0 && (
        <Block title="Upcoming meetings and site visits" testId="mywork-upcoming">
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {events.slice(0, 5).map((e) => (
              <div key={e.kind + e.id} data-testid="mywork-event" style={{ fontSize: 13, color: C.text }}>
                <span style={{ fontSize: 10.5, color: C.muted, marginRight: 6 }}>{e.kind === "meeting" ? "Meeting" : "Site visit"}</span>{e.title}
                <div style={{ fontSize: 11, color: C.muted }}>{when(e)}{e.projectName ? ` · ${e.projectName}` : ""}</div>
              </div>
            ))}
          </div>
        </Block>
      )}

      {(leave.length > 0 || holidays.length > 0) && (
        <Block title="Leave and holidays" testId="mywork-leave">
          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5, color: C.sub }}>
            {leave.map((l) => (
              <div key={l.id} data-testid="mywork-leave-item">
                My leave ({l.type}) · {l.startDate === l.endDate ? fmtDate(l.startDate) : `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)}`}
                {l.startDate <= today ? <span style={{ color: C.amber }}> · now</span> : null}
              </div>
            ))}
            {holidays.map((h) => (<div key={h.date} data-testid="mywork-holiday" style={{ color: C.muted }}>Holiday · {fmtDate(h.date)} · {h.name}</div>))}
          </div>
        </Block>
      )}

      {openRevisions.length > 0 && (
        <Block title="Client revisions for me" testId="mywork-revisions">
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {openRevisions.slice(0, 4).map((r) => (
              <div key={r.id} data-testid="mywork-revision" style={{ fontSize: 13 }}>
                <button type="button" onClick={() => onOpenTask(r.taskId)} style={{ all: "unset", cursor: "pointer", color: C.text }}>{r.chip} · {r.task?.title ?? "Task"}</button>
                <div style={{ fontSize: 11, color: C.muted }}>{r.statusLabel}{r.project?.name ? ` · ${r.project.name}` : ""}{r.dueDate ? ` · due ${fmtDate(r.dueDate.slice(0, 10))}` : ""}</div>
              </div>
            ))}
          </div>
        </Block>
      )}

      {feedback.length > 0 && (
        <Block title="Reviewer feedback" testId="mywork-feedback">
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {feedback.map((f) => (
              <div key={f.taskId} data-testid="mywork-feedback-item" style={{ fontSize: 12.5, color: C.sub }}>
                <button type="button" onClick={() => onOpenTask(f.taskId)} style={{ all: "unset", cursor: "pointer", color: C.text, fontSize: 13 }}>{f.taskTitle}</button>
                <span style={{ marginLeft: 6, fontSize: 10.5, color: f.outcome === "approved" ? C.green : C.amber }}>{f.outcome === "approved" ? "approved" : "sent back"}</span>
                <div style={{ color: C.muted, fontSize: 11.5, marginTop: 1, overflowWrap: "anywhere" }}>“{f.remark.length > 160 ? f.remark.slice(0, 160) + "…" : f.remark}”</div>
              </div>
            ))}
          </div>
        </Block>
      )}

      <section data-testid="mywork-summary" style={{ borderTop: `1px solid ${C.border}`, padding: "14px 16px" }}>
        <div className="staff-label-caps" style={{ color: C.muted, marginBottom: 10 }}>My numbers</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {[
            { id: "active", label: "Active", value: String(summary.active) },
            { id: "done-week", label: "Done this week", value: String(summary.doneThisWeek) },
            { id: "pct", label: "Completion", value: summary.completionPct === null ? "—" : `${summary.completionPct}%` },
          ].map((c) => (
            <div key={c.id} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "8px 10px" }}>
              <div style={{ fontSize: 10.5, color: C.muted }}>{c.label}</div>
              <div data-testid={`mywork-sum-${c.id}`} className="staff-mono" style={{ fontSize: 18, color: C.text, marginTop: 2 }}>{c.value}</div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 10, fontSize: 11 }}>
          <Link href={`/${firmSlug}/tasks`} style={{ color: C.muted }}>All my tasks →</Link>
        </div>
      </section>
    </>
  );
}
