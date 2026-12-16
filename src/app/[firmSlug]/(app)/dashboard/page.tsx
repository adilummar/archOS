"use client";
/**
 * Dashboard Page — Arch OS Obsidian design system implementation.
 * Reference: docs/design/arch-os-dashboard.html & A · Obsidian (dark).pdf
 */

import { activateProps } from "@/lib/a11y";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { format } from "date-fns";
import { useAuthStore } from "@/lib/store/auth.store";
import { useDashboardSummary } from "@/hooks/useDashboard";
import { AttendanceTimerTile } from "@/components/dashboard/AttendanceTimerTile";
import { StaffHeroTimers } from "@/components/dashboard/StaffHeroTimers";
import { StaleSessionBanner } from "@/components/dashboard/StaffMyDay";
import { MyTasksPanel } from "@/components/dashboard/MyTasksPanel";
import { StaffCalendar } from "@/components/dashboard/StaffCalendar";
import { PersonalDashboardGrid, agendaLines } from "@/components/dashboard/PersonalDashboard";

/**
 * Ticking leaf components (perf audit F-06): the 1 Hz clock used to live in DashboardPage state,
 * re-rendering the entire 700-line dashboard every second. Now only these tiny nodes tick.
 */
function useNow(intervalMs: number): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function LiveClockTime() {
  const now = useNow(1000);
  return <>{now ? format(now, "h:mma").toLowerCase() : "8:40pm"}</>;
}

function LiveClockDate() {
  const now = useNow(30000);
  return <>{now ? format(now, "d MMM, EEE") : "21 Sep, Mon"}</>;
}

function LiveGreeting() {
  const now = useNow(30000);
  const hour = now ? now.getHours() : 12;
  return <>{hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening"}</>;
}

export default function DashboardPage() {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const firmId = firm?.id || "";

  // Every number comes from GET /api/v1/dashboard/summary (server side, role-scoped, shared formulas); nothing is computed or invented here.
  const { data: summary, isError } = useDashboardSummary(firmId);
  const T = summary?.tasks;
  const num = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n);

  // Bars: real counts only. An empty week is drawn as hairlines with a note, never as filler data.
  const chartDays = summary?.chart ?? [];
  const chartMax = Math.max(1, ...chartDays.map((d) => Math.max(d.due, d.done)));
  const chartEmpty = chartDays.length > 0 && chartDays.every((d) => d.due === 0 && d.done === 0);
  const barHeight = (n: number) => (n === 0 ? 3 : Math.max(8, Math.round((n / chartMax) * 100)));
  const weekDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const chartForRender = chartDays.length
    ? chartDays.map((d) => ({ name: d.day, doneCount: d.done, dueCount: d.due, doneHeight: barHeight(d.done), dueHeight: barHeight(d.due) }))
    : weekDays.map((name) => ({ name, doneCount: 0, dueCount: 0, doneHeight: 3, dueHeight: 3 }));

  // Staff: my meetings and site visits (null per kind = that feature is off for the firm)
  const myEvents = summary?.myEvents ?? null;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const staffEventsLine = myEvents
    ? [
        myEvents.meetings ? plural(myEvents.meetings.scheduled, "Meeting", "Meetings") : null,
        myEvents.siteVisits ? plural(myEvents.siteVisits.scheduled, "Site Visit", "Site Visits") : null,
      ]
        .filter(Boolean)
        .join(", ")
        .concat(myEvents.meetings || myEvents.siteVisits ? " Scheduled" : "")
    : "";
  const team = summary?.team ?? null;
  const personalDash = user?.role === "staff" || user?.role === "team_lead";
  const showStaffTile = user?.role !== "staff" && (!summary || summary.team !== null);
  const maxOpen = Math.max(1, ...(team?.rows ?? []).map((r) => r.open));
  const STATE_COLOR: Record<string, string> = { present: "#9FE8B5", late: "#FFC38A", leave: "#8FC0FF", absent: "#FF9A8F", off: "#8C877D" };
  const week = summary?.week ?? null;
  const ringPct = week?.utilizationPct === null || week?.utilizationPct === undefined ? 0 : Math.max(0, Math.min(100, week.utilizationPct));

  if (!user || !firm) {
    return (
      <div style={{ padding: 40, background: "#080808", minHeight: "100vh" }}>
        <div style={{ height: 210, background: "rgba(255,255,255,0.04)", borderRadius: 10 }} />
      </div>
    );
  }

  return (
    <div
      style={{
        position: "relative",
        minHeight: "100%",
        background: "#080808",
        color: "#FFFFFF",
        fontFamily: "var(--font-sans)",
        overflow: "hidden",
      }}
    >
      {/* Ambient Green Background Glow (Reference exact ellipse, rotated 18deg, top-right) */}
      <div aria-hidden="true" className="obsidian-glow" />

      {/* m-dash: the Admin and Staff phone layouts (src/styles/mobile.css); no effect from 768 px up */}
      <div
        className={user.role === "admin" ? "m-dash" : user.role === "staff" ? "m-dash m-dash-staff" : undefined}
        style={{
          position: "relative",
          zIndex: 1,
          padding: "10px 40px 40px 40px",
          display: "flex",
          flexDirection: "column",
          minHeight: "calc(100vh - 64px)",
          boxSizing: "border-box",
        }}
      >
        {/* Time and Greeting Section (Indented 64px on desktop) */}
        <section
          className="m-dash-head flex flex-col gap-5 mt-2 md:mt-2.5 ml-0 md:ml-16"
        >
          {/* Clock and Date */}
          <div>
            <div
              id="clock"
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: 40,
                fontWeight: 400,
                lineHeight: 1.1,
                color: "#FFFFFF",
              }}
            >
              <LiveClockTime />
            </div>
            <div
              id="date"
              style={{
                fontSize: 13,
                marginTop: 4,
                color: "#FFFFFF",
                fontWeight: 400,
              }}
            >
              <LiveClockDate />
            </div>
          </div>

          {/* Greeting row with 2px white divider */}
          <div className="flex items-center gap-5 flex-wrap">
            <div
              style={{
                fontSize: 16,
                lineHeight: 1.5,
                color: "#E8E5E1",
                fontWeight: 400,
              }}
            >
              <LiveGreeting />,
              <br />
              {personalDash ? user.name.split(" ")[0] : firm.name || user.name.split(" ")[0]}
            </div>

            {/* 2px Solid White Divider */}
            <div
              className="hidden sm:block"
              style={{
                width: 2,
                height: 48,
                background: "#FFFFFF",
              }}
            />

            <div
              style={{
                fontSize: 16,
                lineHeight: 1.5,
                color: "#E8E5E1",
                fontWeight: 400,
              }}
            >
              {personalDash && summary?.personal ? (
                agendaLines(summary).map((l, i, arr) => (
                  <span key={i} data-testid="dash-agenda-line">
                    <b style={{ fontWeight: 500, color: "#F3F1EE" }}>{l.head}</b>
                    <span style={{ fontSize: 12, color: "#CFCAC4" }}> · {l.rest}</span>
                    {i < arr.length - 1 ? <br /> : null}
                  </span>
                ))
              ) : (summary
                ? [
                    `${summary.tasks.dueToday} Deadline${summary.tasks.dueToday === 1 ? "" : "s"} Today`,
                    ...(summary.approvals
                      ? [`${summary.approvals.count} Approval${summary.approvals.count === 1 ? "" : "s"} Waiting`]
                      : user.role === "staff"
                        ? [`${summary.tasks.inReview} In Review`]
                        : []),
                    // Staff see THEIR meetings and site visits instead of project health (at risk); nothing when both features are off.
                    ...(user.role === "staff"
                      ? staffEventsLine
                        ? [staffEventsLine]
                        : []
                      : [`${summary.projects.atRisk} Project${summary.projects.atRisk === 1 ? "" : "s"} at Risk`]),
                  ]
                : [isError ? "Numbers are unavailable right now" : "Loading your numbers…"]
              ).map((line, i, arr) => (
                <span key={i}>
                  {line}
                  {i < arr.length - 1 ? " ·" : ""}
                  {i < arr.length - 1 ? <br /> : null}
                </span>
              ))}
            </div>
          </div>

        </section>

        {/* Staff and Team Leads (people who run their own timers): open work sessions from an earlier day that need resolving */}
        {(user.role === "staff" || user.role === "team_lead") && <StaleSessionBanner />}

        {/* Flexible Vertical Spacer */}
        <div className="m-dash-gap" style={{ flex: 1, minHeight: 24 }} />

        {personalDash && (
          <PersonalDashboardGrid
            summary={summary}
            firmId={firmId}
            slug={params.firmSlug}
            role={user.role}
            alertsOn={!!firm.enabledFeatures?.includes("ALERTS")}
          />
        )}

        {/* Dashboard Grid — Responsive across Desktop, Tablet, and Mobile with flexible row sizing */}
        <section
          className="m-dash-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-3.5"
          style={{
            gridAutoRows: "minmax(236px, auto)",
            marginTop: personalDash ? 14 : undefined,
          }}
        >
          {!personalDash && (<>
          {/* =========================================================================
              ROW 1, COLS 1-2: OPEN TASKS CHART TILE (Refined & Unclipped)
             ========================================================================= */}
          <article
            className="m-dash-tasks t cursor-pointer col-span-1 md:col-span-2 lg:col-span-2 flex flex-col justify-between"
            {...activateProps(() => router.push(`/${params.firmSlug}/tasks`))}
            style={{
              padding: "18px 20px",
              gap: 16,
              minHeight: 236,
            }}
          >
            {/* Header: Left = open tasks, count, subtitle; Right = Due today & In review badges */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <div
                  className="s"
                  style={{
                    fontSize: "11px",
                    letterSpacing: "0.04em",
                    textTransform: "uppercase",
                    opacity: 0.75,
                  }}
                >
                  open tasks
                </div>
                <div
                  className="n"
                  style={{
                    fontSize: "34px",
                    fontWeight: 400,
                    lineHeight: 1.1,
                    marginTop: "2px",
                  }}
                >
                  {T ? T.active : "—"}
                </div>
                <div
                  className="s"
                  style={{
                    fontSize: "11px",
                    color: "rgba(255, 255, 255, 0.8)",
                    marginTop: "3px",
                  }}
                >
                  Done vs Due · This week
                </div>
              </div>

              {/* Right: compact Due today and In review badges (No redundant standalone Task label) */}
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    router.push(`/${params.firmSlug}/tasks?filter=due_today`);
                  }}
                  className="ch hover:bg-white/20 transition-colors"
                  style={{
                    cursor: "pointer",
                    padding: "4px 10px",
                    fontSize: "11px",
                    borderRadius: "99px",
                    background: "rgba(255, 255, 255, 0.12)",
                    color: "#F3F1EE",
                    border: "none",
                  }}
                >
                  Due today {T ? T.dueToday : "—"}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    // Approvals section is Admin / Team Lead only; Staff land on their plain task list.
                    router.push(`/${params.firmSlug}/tasks${user.role === "staff" ? "" : "?section=approvals"}`);
                  }}
                  className="ch hover:bg-white/20 transition-colors"
                  style={{
                    cursor: "pointer",
                    padding: "4px 10px",
                    fontSize: "11px",
                    borderRadius: "99px",
                    background: "rgba(255, 255, 255, 0.12)",
                    color: "#F3F1EE",
                    border: "none",
                  }}
                >
                  In review {T ? T.inReview : "—"}
                </button>
              </div>
            </div>

            {/* Middle & Bottom Area: 7-day Bar Chart + Side-by-Side Summary Metrics */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-4 mt-auto">
              {/* 7-day Done vs Due Bar Chart */}
              <div className="flex-1 flex flex-col justify-end min-w-0">
                {/* Responsive Bars Container */}
                <div
                  className="flex items-end gap-2 sm:gap-3 h-[64px] w-full"
                  role="img"
                  aria-label="Tasks done versus due, Monday to Sunday"
                >
                  {chartForRender.map((d, i) => (
                    <div
                      key={i}
                      className="flex-1 flex gap-1 items-end h-full min-w-0"
                      title={`${d.name}: ${d.doneCount} done, ${d.dueCount} due`}
                    >
                      {/* Done bar (Clear Green) */}
                      <div
                        style={{
                          height: `${d.doneHeight}%`,
                          backgroundColor: "#6FDC95",
                          borderRadius: "3px 3px 0 0",
                        }}
                        className="flex-1 min-w-[5px] transition-all duration-300"
                      />
                      {/* Due bar (Clear Slate Neutral) */}
                      <div
                        style={{
                          height: `${d.dueHeight}%`,
                          backgroundColor: "rgba(255, 255, 255, 0.38)",
                          borderRadius: "3px 3px 0 0",
                        }}
                        className="flex-1 min-w-[5px] transition-all duration-300"
                      />
                    </div>
                  ))}
                </div>

                {chartEmpty ? <div className="s" style={{ fontSize: 11, marginTop: 6 }}>Nothing due or completed this week</div> : null}
                {/* Day labels beneath bars */}
                <div className="flex gap-2 sm:gap-3 mt-2 text-[#CFCAC4] text-[11px] font-normal text-center select-none">
                  {chartForRender.map((d, i) => (
                    <span key={i} className="flex-1 text-center truncate">
                      {d.name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Side-by-side Summary Metrics: Overdue and Priority */}
              <div className="m-dash-counts flex items-end gap-5 sm:gap-7 justify-end shrink-0 sm:ml-4 pb-0.5">
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    router.push(`/${params.firmSlug}/tasks?filter=overdue`);
                  }}
                  className="cursor-pointer transition-opacity hover:opacity-80 text-right group"
                >
                  <div className="text-2xl sm:text-3xl font-normal text-[#FF8A3D] leading-none mb-1 group-hover:underline">
                    {T ? T.overdue : "—"}
                  </div>
                  <div className="text-[11px] text-[var(--color-status-overdue-text)] font-medium tracking-wide">
                    overdue tasks
                  </div>
                </div>

                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    router.push(`/${params.firmSlug}/tasks?filter=priority`);
                  }}
                  className="cursor-pointer transition-opacity hover:opacity-80 text-right group"
                >
                  <div className="text-2xl sm:text-3xl font-normal text-white leading-none mb-1 group-hover:underline">
                    {T ? T.priority : "—"}
                  </div>
                  <div className="text-[11px] text-[#CFCAC4] font-medium tracking-wide">
                    priority tasks
                  </div>
                </div>
              </div>
            </div>
          </article>

          {/* =========================================================================
              ROW 1, COL 3: APPROVAL TILE (Admin / Team Lead) or THIS WEEK (everyone else: nothing waits on them to approve)
             ========================================================================= */}
          {summary && !summary.canApprove ? (
            <article
              className="m-dash-stat t cursor-pointer col-span-1 flex flex-col justify-between"
              {...activateProps(() => router.push(`/${params.firmSlug}/tasks`))}
              style={{ padding: "18px 20px", minHeight: 236 }}
            >
              <div>
                <div style={{ textAlign: "right", fontSize: 15, color: "#F3F1EE" }}>This week</div>
                <div className="s" style={{ marginTop: 6, textAlign: "right", color: "#FFC38A" }}>
                  {summary.thisWeek?.count ?? 0} due until Sunday
                </div>
                <div className="s" style={{ marginTop: 12, textAlign: "right", lineHeight: 1.4 }}>
                  {summary.thisWeek && summary.thisWeek.titles.length > 0
                    ? summary.thisWeek.titles.map((title, i) => (
                        <span key={i}>
                          {i > 0 ? <br /> : null}
                          {title}
                        </span>
                      ))
                    : "Nothing due this week"}
                </div>
              </div>
              <div className="n" style={{ textAlign: "right", marginTop: "auto" }}>
                {summary.thisWeek?.count ?? 0}
              </div>
            </article>
          ) : (
            <article
              className="m-dash-stat t cursor-pointer col-span-1 flex flex-col justify-between"
              {...activateProps(() => router.push(`/${params.firmSlug}/tasks?section=approvals`))}
              style={{ padding: "18px 20px", minHeight: 236 }}
            >
              <div>
                <div style={{ textAlign: "right", fontSize: 15, color: "#F3F1EE" }}>Approval</div>
                <div className="s" style={{ marginTop: 6, textAlign: "right", color: "#FFC38A" }}>
                  {summary ? `${summary.approvals?.count ?? 0} waiting on you` : "—"}
                </div>
                <div className="s" style={{ marginTop: 12, textAlign: "right", lineHeight: 1.4 }}>
                  {summary && summary.approvals && summary.approvals.titles.length > 0
                    ? summary.approvals.titles.map((title, i) => (
                        <span key={i}>
                          {i > 0 ? <br /> : null}
                          {title}
                        </span>
                      ))
                    : summary
                      ? "Nothing waiting for review"
                      : ""}
                </div>
              </div>
              <div className="n" style={{ textAlign: "right", marginTop: "auto" }}>
                {num(summary?.approvals?.count)}
              </div>
            </article>
          )}

{/* =========================================================================
              ROW 1, COL 4: OVERVIEW TILE (this week: utilization and on-time check-ins from attendance records)
             ========================================================================= */}
          {/* Staff: the tile is kept but deliberately EMPTY for now (the owner will say what goes here); the utilization numbers are not for Staff. */}
          {user.role === "staff" && (
            <article className="t col-span-1 flex flex-col" data-testid="staff-overview-empty" style={{ padding: "18px 20px", minHeight: 236 }}>
              <div className="r" style={{ justifyContent: "space-between" }}>
                <span style={{ fontSize: 15, color: "#F3F1EE" }}>Overview</span>
              </div>
            </article>
          )}
          {user.role !== "staff" && (
          <article
            className="m-dash-overview t col-span-1 flex flex-col"
            data-testid="overview-tile"
            style={{ padding: "18px 20px", minHeight: 236 }}
            title={week ? `Tracked work time ÷ expected office hours so far this week (${week.people} ${week.people === 1 ? "person" : "people"})` : undefined}
          >
            <div className="r" style={{ justifyContent: "space-between" }}>
              <span style={{ fontSize: 15, color: "#F3F1EE" }}>Overview</span>
              <span className="s">this week</span>
            </div>
            {summary && !week ? (
              <div className="s my-auto">Attendance tracking is not enabled for this firm.</div>
            ) : (
              <div className="flex items-center gap-3.5 my-auto">
                <svg
                  width="84"
                  height="84"
                  viewBox="0 0 100 100"
                  role="img"
                  aria-label={week?.utilizationPct === null || week?.utilizationPct === undefined ? "Studio utilization not available yet" : `Studio utilization ${week.utilizationPct} percent`}
                  style={{ flex: "none" }}
                >
                  <circle cx="50" cy="50" r="38" fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="10" />
                  <circle
                    cx="50"
                    cy="50"
                    r="38"
                    fill="none"
                    stroke="#8FDDA8"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={`${(ringPct / 100) * 238.8} 238.8`}
                    transform="rotate(-90 50 50)"
                  />
                  <text x="50" y="56" textAnchor="middle" fontSize="22" fill="#F3F1EE" fontFamily="var(--font-sans)">
                    {week?.utilizationPct === null || week?.utilizationPct === undefined ? "—" : `${week.utilizationPct}%`}
                  </text>
                </svg>
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <div className="s">Utilization</div>
                  <div style={{ fontSize: 12 }}>
                    On-time <b>{week?.onTimePct === null || week?.onTimePct === undefined ? "—" : `${week.onTimePct}%`}</b>
                  </div>
                  {/* DASH-07: no tracked time this week means no trend, and no change is not good news: both stay neutral. */}
                  {week && week.deltaUtilization !== null && week.trackedMinutes > 0 ? (
                    <div style={{ fontSize: 12, color: week.deltaUtilization > 0 ? "#9FE8B5" : week.deltaUtilization < 0 ? "#FFC38A" : "#CFCAC4" }}>
                      {week.deltaUtilization === 0 ? "No change vs last wk" : `${week.deltaUtilization > 0 ? "+" : ""}${week.deltaUtilization} pts vs last wk`}
                    </div>
                  ) : week ? (
                    <div style={{ fontSize: 12, color: "#CFCAC4" }}>— vs last wk</div>
                  ) : null}
                </div>
              </div>
            )}
          </article>
          )}

{/* =========================================================================
              ROW 2, COL 1: ATTENDANCE LIVE TIMER TILE (Universal)
             ========================================================================= */}
          {user.role === "staff" ? (
            <article
              className="t-accent col-span-1 md:col-span-2 lg:col-span-2"
              data-testid="staff-my-day"
              style={{ padding: "14px", minHeight: 236, boxSizing: "border-box" }}
            >
              <StaffHeroTimers firmSlug={params.firmSlug} />
            </article>
          ) : (
            <>
              {/* Team Lead: their own workday + task timers (the same component Staff use) next to the Quick Actions */}
              {user.role === "team_lead" && (
                <article
                  className="t-accent col-span-1 md:col-span-2 lg:col-span-2"
                  data-testid="lead-my-day"
                  style={{ padding: "14px", minHeight: 236, boxSizing: "border-box" }}
                >
                  <StaffHeroTimers firmSlug={params.firmSlug} />
                </article>
              )}
              <AttendanceTimerTile
                firmSlug={params.firmSlug}
                firmId={firmId}
                userId={user?.id || ""}
                role={user?.role}
              />
            </>
          )}

          {/* =========================================================================
              ROW 2, COL 2: PROJECT TILE (active projects in the caller's scope; at risk = an overdue open task)
             ========================================================================= */}
          {user.role === "staff" ? (
            /* Staff: THEIR meetings and site visits (no project health). If both features are off, just the number of projects they are on. */
            <article
              className="m-dash-stat t col-span-1 md:col-span-2 lg:col-span-2 flex flex-col justify-between"
              data-testid="staff-events-tile"
              style={{ padding: "18px 20px", minHeight: 236 }}
            >
              {myEvents && (myEvents.meetings || myEvents.siteVisits) ? (
                <div>
                  <div className="s">meetings and site visits</div>
                  <div className="n" data-testid="staff-events-scheduled" style={{ marginTop: 2 }}>
                    {(myEvents.meetings?.scheduled ?? 0) + (myEvents.siteVisits?.scheduled ?? 0)}
                  </div>
                  <div className="s" style={{ marginTop: 2 }}>scheduled for you</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14, fontSize: 13, color: "#E8E5E1" }}>
                    {myEvents.meetings && (
                      <div data-testid="staff-events-meetings" style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <span className="s">Meetings</span>
                        <span style={{ fontFamily: "var(--font-mono)" }}>{myEvents.meetings.scheduled} scheduled · {myEvents.meetings.held} attended</span>
                      </div>
                    )}
                    {myEvents.siteVisits && (
                      <div data-testid="staff-events-visits" style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <span className="s">Site visits</span>
                        <span style={{ fontFamily: "var(--font-mono)" }}>{myEvents.siteVisits.scheduled} scheduled · {myEvents.siteVisits.held} attended</span>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="s">active project</div>
                  <div className="n" style={{ marginTop: 2 }}>{num(summary?.projects.active)}</div>
                  <div className="s" style={{ marginTop: 6 }}>{summary ? (summary.projects.active === 0 ? "No active projects" : "you are on") : "—"}</div>
                </div>
              )}
              <div style={{ marginTop: "auto", fontSize: 15, color: "#F3F1EE" }}>{myEvents && (myEvents.meetings || myEvents.siteVisits) ? "Meetings & visits" : "Project"}</div>
            </article>
          ) : (
          <article
            className="m-dash-stat t cursor-pointer col-span-1 flex flex-col justify-between"
            {...activateProps(() => router.push(`/${params.firmSlug}/projects`))}
            style={{ padding: "18px 20px", minHeight: 236 }}
          >
            <div>
              <div className="s">active project</div>
              <div className="n" style={{ marginTop: 2 }}>{num(summary?.projects.active)}</div>
              <div style={{ display: "flex", height: 6, borderRadius: 99, overflow: "hidden", gap: 2, marginTop: 10, background: "rgba(255,255,255,.1)" }}>
                {summary && summary.projects.active > 0 ? (
                  <>
                    {summary.projects.onTrack > 0 ? <div style={{ flex: summary.projects.onTrack, background: "#6FDC95" }} /> : null}
                    {summary.projects.atRisk > 0 ? <div style={{ flex: summary.projects.atRisk, background: "#FF6B5E" }} /> : null}
                  </>
                ) : null}
              </div>
              <div className="s" style={{ marginTop: 6 }}>
                {summary ? (
                  summary.projects.active === 0 ? (
                    "No active projects"
                  ) : (
                    <>
                      {summary.projects.onTrack} on track ·{" "}
                      <span style={{ color: "#FF9A8F" }}>{summary.projects.atRisk} at risk</span>
                    </>
                  )
                ) : (
                  "—"
                )}
              </div>
            </div>
            <div style={{ marginTop: "auto", fontSize: 15, color: "#F3F1EE" }}>Project</div>
          </article>
          )}

          </>)}

          {/* Team Lead (personal dashboard): Quick Actions next to the Team tile */}
          {personalDash && user.role === "team_lead" && (
            <AttendanceTimerTile firmSlug={params.firmSlug} firmId={firmId} userId={user?.id || ""} role={user?.role} />
          )}

{/* =========================================================================
              ROW 2, COLS 3-4: TEAM TILE (open tasks and today's real check-in; Admin / Team Lead / Accounts only)
             ========================================================================= */}
          {showStaffTile && (
          <article
            className={`m-dash-team t cursor-pointer col-span-1 md:col-span-2 ${user.role === "team_lead" ? "lg:col-span-3" : "lg:col-span-2"} flex flex-col justify-between`}
            {...activateProps(() => router.push(`/${params.firmSlug}/staff`))}
            style={{ padding: "16px 18px", gap: 8, minHeight: 236 }}
          >
            <div className="r" style={{ justifyContent: "space-between" }}>
              <span style={{ fontSize: 15, color: "#F3F1EE" }}>Team</span>
              {/* DASH-06: this count is Staff and Team Leads only, so it can differ from the Team page, which counts every active user. */}
              <span className="s" title="Counts Staff and Team Leads. Admins and Accounts are not included.">
                Open tasks · check-in{" "}
                <b style={{ color: "#9FE8B5" }}>
                  {team ? (team.nonWorkingDay && team.present === 0 ? "Non-working day" : `${team.present} of ${team.total} staff in`) : "—"}
                </b>
              </span>
            </div>

            <div className="flex flex-col gap-1.5 my-auto">
              {team && team.rows.length === 0 ? <div className="s">No team members yet</div> : null}
              {(team?.rows ?? []).map((row) => (
                <div key={row.userId} className="sr">
                  <span style={{ fontSize: 12, width: 48, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {row.name.split(" ")[0]}
                    {user.role === "admin" ? <span className="m-only"> {row.name.split(" ").slice(1).join(" ")}</span> : null}
                  </span>
                  <div className="bar">
                    <div style={{ width: `${row.open === 0 ? 0 : Math.max(6, Math.round((row.open / maxOpen) * 100))}%`, height: "100%", background: row.overdue > 0 ? "#FFA64D" : "#6FDC95" }} />
                  </div>
                  <span style={{ fontSize: 11, width: 92, textAlign: "right", color: row.overdue > 0 ? "#FFC38A" : "#9FE8B5", fontWeight: 500 }}>
                    {row.open} open{row.overdue > 0 ? ` · ${row.overdue} late` : ""}
                  </span>
                  <span style={{ fontSize: 11, width: 130, textAlign: "right" }} className="s">
                    <b style={{ color: STATE_COLOR[row.state] ?? "#CFCAC4" }}>{row.label}</b>
                  </span>
                </div>
              ))}
            </div>

            <div className="s" style={{ fontSize: 11, marginTop: "auto" }}>
              Open tasks are not completed or cancelled; late = past due. Check-in and lateness come from the attendance records.
            </div>
          </article>
          )}

          {/* Staff: calendar (week / month) of their own tasks due, meetings, site visits, leave and holidays. */}
          {user.role === "staff" && <StaffCalendar firmSlug={params.firmSlug} className="col-span-1 md:col-span-2 lg:col-span-4" />}
        </section>

        {/* Staff and Team Lead: one My Tasks panel (today, to do, in review, client revisions, done; Team Lead also "To review") */}
        {(user.role === "staff" || user.role === "team_lead") && <MyTasksPanel firmSlug={params.firmSlug} />}
      </div>
    </div>
  );
}
