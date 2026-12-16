"use client";
/**
 * MyWorkday — the Team Lead's own time and attendance on My Desk: the SAME workday + task timers Staff use (StaffHeroTimers: check-in
 * with a task, breaks, interim departure, check-out, the running task timer), plus this week's hours, days present and late arrivals.
 * Nothing new is stored or computed here: the timers read GET /api/v1/staff-workspace (by the caller's own id), the week numbers come
 * from the caller's own attendance history (effective minutes, firm timezone, Monday to today) via src/lib/my-work.ts, so a Team Lead's
 * hours land in exactly the same records Admin already sees on the Attendance page.
 */
import { useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { StaffHeroTimers } from "@/components/dashboard/StaffHeroTimers";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";
import { useAttendanceHistory } from "@/hooks/useAttendance";
import { getTodayInTimezone } from "@/lib/timezone";
import { summarizeAttendanceWeek } from "@/lib/my-work";

const C = { card: "#111111", border: "#2B2B2B", text: "#F5F2EB", muted: "#8C877D", sub: "#CFCAC4", warn: "#FFC38A" };
const hm = (mins: number) => { const m = Math.max(0, Math.round(mins)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };


export function MyWorkday({ firmSlug }: { firmSlug: string }) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id ?? "";
  const tz = firm?.timezone || "Asia/Kolkata";
  const attendanceOn = (firm?.enabledFeatures ?? []).includes("ATTENDANCE");
  const today = useMemo(() => getTodayInTimezone(tz), [tz]);
  const { data: ws } = useStaffWorkspace();
  const { data: history, refetch: refetchHistory } = useAttendanceHistory(firmId, user?.id ?? "", { enabled: attendanceOn });
  // Check-in / break / check-out go through the workspace endpoints, which do not refresh the history query: refetch it when the workday status changes.
  const workdayStatus = ws?.workday?.status;
  const lastStatus = useRef(workdayStatus);
  useEffect(() => {
    if (lastStatus.current !== undefined && workdayStatus !== lastStatus.current && attendanceOn) void refetchHistory();
    lastStatus.current = workdayStatus;
  }, [workdayStatus, attendanceOn, refetchHistory]);
  const week = useMemo(() => (history ? summarizeAttendanceWeek(history, today) : null), [history, today]);
  const stale = ws?.staleSessions ?? [];

  return (
    <section data-testid="mydesk-workday" aria-label="My workday" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="staff-label-caps" style={{ color: C.muted }}>My workday</div>

      {stale.length > 0 && (
        <div role="alert" data-testid="mydesk-stale" style={{ display: "flex", alignItems: "flex-start", gap: 10, background: "rgba(255,166,77,0.08)", border: "1px solid rgba(255,166,77,0.25)", borderRadius: 12, padding: "12px 14px" }}>
          <AlertTriangle size={16} color="#FFA64D" style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ fontSize: 12.5, color: C.sub }}>
            <b style={{ color: "#FFA64D", fontWeight: 600 }}>{stale.length} work session{stale.length === 1 ? "" : "s"} from an earlier day {stale.length === 1 ? "was" : "were"} left open.</b>{" "}
            It is not a running timer and is not counted until it is resolved. {user?.role === "team_lead" ? "An Admin will resolve it (Tasks → Approvals)" : "Your Admin or Team Lead will resolve it (Tasks → Approvals)"}; tell them when you really stopped. A missed check-out can be corrected from{" "}
            <Link href={`/${firmSlug}/attendance`} style={{ color: C.text }}>Attendance</Link>.
          </div>
        </div>
      )}

      <article className="t-accent" data-testid="mydesk-timers" style={{ padding: 14, boxSizing: "border-box" }}>
        <StaffHeroTimers firmSlug={firmSlug} />
      </article>

      {attendanceOn && (
        <div data-testid="mydesk-week" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {[
            { id: "hours", label: "Hours this week", value: week ? hm(week.minutes) : "—" },
            { id: "days", label: "Days present", value: week ? String(week.days) : "—" },
            { id: "late", label: "Late arrivals", value: week ? String(week.late) : "—", tone: week && week.late > 0 ? C.warn : undefined },
          ].map((c) => (
            <div key={c.id} style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 14px", minWidth: 110, flex: "1 1 110px" }}>
              <div className="staff-label-caps" style={{ color: C.muted }}>{c.label}</div>
              <div data-testid={`mydesk-week-${c.id}`} className="staff-mono" style={{ fontSize: 20, color: c.tone ?? C.text, marginTop: 4 }}>{c.value}</div>
            </div>
          ))}
          <Link href={`/${firmSlug}/attendance`} style={{ alignSelf: "center", fontSize: 12.5, color: C.sub }}>Full attendance history →</Link>
        </div>
      )}
    </section>
  );
}
