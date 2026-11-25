"use client";

import React, { useMemo, useState } from "react";
import { format, parseISO, isBefore, formatDistanceToNow } from "date-fns";
import { AlertCircle, RefreshCw, Clock, Calendar, CheckCircle2 } from "lucide-react";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { useTasks } from "@/hooks/useTasks";
import { useProjectLogs, useProjectWorkTime, formatWorkSeconds } from "@/hooks/useProjects";
import { formatTimeShare } from "@/lib/project-time-share";
import { calculateProjectDuration } from "@/lib/project-duration";
import { getDateInTimezone } from "@/lib/timezone";
import { isTaskCompleted } from "@/lib/task-utils";
import type { Project, Task, ActivityLog } from "@/lib/store/types";

interface OverviewTabProps {
  project: Project;
  tasks?: Task[];
}

export function OverviewTab({ project, tasks: propTasks }: OverviewTabProps) {
  const users = useFirmStore((s) => s.users);
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const timeZone = firm?.timezone || "Asia/Kolkata";

  const { data: fetchedTasks = [] } = useTasks(project.firmId);
  const tasks = propTasks && propTasks.length > 0 ? propTasks : fetchedTasks;

  // Real database activity logs query
  const {
    data: apiLogs,
    isLoading: isLogsLoading,
    isError: isLogsError,
    error: logsError,
    refetch: refetchLogs,
  } = useProjectLogs(project.firmId, project.id);

  // Fallback to project.activityLogs while query hydrates
  const activityList = useMemo(() => {
    return apiLogs || project.activityLogs || [];
  }, [apiLogs, project.activityLogs]);

  // Deadline filter state: default to 'week'
  const [deadlineFilter, setDeadlineFilter] = useState<"week" | "month">("week");

  const stages = project.stages || [];
  const currentStageIndex = stages.findIndex((s) => s.id === project.currentStageId);
  const activeStageIndex = currentStageIndex >= 0 ? currentStageIndex : 0;
  const currentStage = stages[activeStageIndex];

  // 1. Overall progress calculation
  const totalStages = stages.length;
  const completedStages = stages.filter((s) => s.status === "completed").length;
  const totalTasks = tasks.length;
  const completedTasks = tasks.filter((t) => isTaskCompleted(t.status)).length;

  const progressPercent = useMemo(() => {
    if (totalStages > 0 && totalTasks > 0) {
      const stageRatio = completedStages / totalStages;
      const taskRatio = completedTasks / totalTasks;
      return Math.round(((stageRatio + taskRatio) / 2) * 100);
    }
    if (totalStages > 0) {
      return Math.round((completedStages / totalStages) * 100);
    }
    if (totalTasks > 0) {
      return Math.round((completedTasks / totalTasks) * 100);
    }
    return 0;
  }, [totalStages, completedStages, totalTasks, completedTasks]);

  // 2. Schedule health & overdue count
  const overdueTasks = useMemo(() => {
    const todayStr = getDateInTimezone(new Date(), timeZone);
    return tasks.filter((t) => {
      if (isTaskCompleted(t.status) || t.status === "cancelled") return false;
      if (!t.dueDate) return false;
      const dueStr = getDateInTimezone(t.dueDate, timeZone);
      return dueStr < todayStr;
    });
  }, [tasks, timeZone]);

  const isScheduleRisk = overdueTasks.length > 0;

  // 3. Project Duration calculation (persisted startDate in firm timezone)
  const duration = useMemo(() => {
    return calculateProjectDuration(project.startDate, timeZone);
  }, [project.startDate, timeZone]);

  // 4. Upcoming deadlines with Week & Month filtering
  const todayStr = useMemo(() => getDateInTimezone(new Date(), timeZone), [timeZone]);

  const { weekStartStr, weekEndStr, monthStartStr, monthEndStr } = useMemo(() => {
    const [tY, tM, tD] = todayStr.split("-").map(Number);
    const todayUtc = new Date(Date.UTC(tY, tM - 1, tD));

    // Monday-start week convention
    const daysSinceMonday = (todayUtc.getUTCDay() + 6) % 7;
    const wStart = new Date(todayUtc);
    wStart.setUTCDate(todayUtc.getUTCDate() - daysSinceMonday);
    const wEnd = new Date(wStart);
    wEnd.setUTCDate(wStart.getUTCDate() + 6);

    // Current calendar month boundaries
    const mStart = new Date(Date.UTC(tY, tM - 1, 1));
    const mNext = new Date(Date.UTC(tY, tM, 1));
    const mEnd = new Date(mNext.getTime() - 24 * 60 * 60 * 1000);

    return {
      weekStartStr: wStart.toISOString().slice(0, 10),
      weekEndStr: wEnd.toISOString().slice(0, 10),
      monthStartStr: mStart.toISOString().slice(0, 10),
      monthEndStr: mEnd.toISOString().slice(0, 10),
    };
  }, [todayStr]);

  const filteredDeadlines = useMemo(() => {
    return tasks
      .filter((t) => {
        if (t.projectId !== project.id) return false;
        if (t.isArchived) return false;
        if (isTaskCompleted(t.status) || t.status === "cancelled") return false;
        if (!t.dueDate) return false;

        // Staff role authorization: only assigned tasks or unassigned project tasks
        if (user?.role === "staff" && t.assigneeId && t.assigneeId !== user.id) {
          return false;
        }

        const taskDueStr = getDateInTimezone(t.dueDate, timeZone);
        if (!taskDueStr) return false;

        if (deadlineFilter === "week") {
          return taskDueStr >= weekStartStr && taskDueStr <= weekEndStr;
        } else {
          return taskDueStr >= monthStartStr && taskDueStr <= monthEndStr;
        }
      })
      .sort((a, b) => {
        const dueA = getDateInTimezone(a.dueDate, timeZone);
        const dueB = getDateInTimezone(b.dueDate, timeZone);
        return dueA.localeCompare(dueB);
      });
  }, [tasks, project.id, user, deadlineFilter, timeZone, weekStartStr, weekEndStr, monthStartStr, monthEndStr]);

  // 5. Team workload (derived from staff assigned to this project)
  const teamWorkload = useMemo(() => {
    const projectStaffIds = project.staffIds || [];
    const assignedUsers = users.filter((u) => projectStaffIds.includes(u.id));

    return assignedUsers.map((member) => {
      const userTasksCount = tasks.filter((t) => t.assigneeId === member.id).length;
      const pct = totalTasks > 0 ? Math.round((userTasksCount / totalTasks) * 100) : 0;
      return {
        member,
        tasksCount: userTasksCount,
        percentage: pct,
      };
    });
  }, [project.staffIds, users, tasks, totalTasks]);

  // Time per person (Admin / Accounts / Team Lead only; Staff never see anyone's time, the API answers 403 so the query is off).
  const canSeeTime = user?.role === "admin" || user?.role === "accounts" || user?.role === "team_lead";
  const { data: workTime } = useProjectWorkTime(project.firmId, project.id, canSeeTime);
  const timeByUser = useMemo(() => new Map((workTime?.byUser ?? []).map((u) => [u.userId, u.seconds])), [workTime]);
  // Former members / the team lead who logged time but are not in the member list still belong in the breakdown, so it adds up.
  const extraTimeRows = useMemo(() => {
    if (!workTime) return [];
    const listed = new Set(teamWorkload.map((w) => w.member.id));
    return workTime.byUser.filter((u) => !listed.has(u.userId) && (u.seconds > 0 || u.isMember));
  }, [workTime, teamWorkload]);

  return (
    <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 16 }}>
      {/* 4 Summary Cards */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 12,
        }}
      >
        {/* Overall progress */}
        <div className="pw-card">
          <div className="pw-lbl">Overall progress</div>
          <div className="pw-big" style={{ marginTop: 8 }}>
            {progressPercent}%
          </div>
          <div className="pw-bar" style={{ marginTop: 12 }}>
            <i style={{ width: `${progressPercent}%` }} />
          </div>
        </div>

        {/* Current milestone */}
        <div className="pw-card">
          <div className="pw-lbl">Current milestone</div>
          <div className="pw-big" style={{ marginTop: 8 }}>
            {totalStages > 0 ? activeStageIndex + 1 : 0}
            <span style={{ color: "#8c8c8c", fontWeight: 300 }}>/{totalStages}</span>
          </div>
          <div className="pw-sub" style={{ marginTop: 8 }}>
            {currentStage?.name || "No active milestone"}
          </div>
        </div>

        {/* Schedule */}
        <div className="pw-card">
          <div className="pw-lbl">Schedule</div>
          <div style={{ marginTop: 10 }}>
            {isScheduleRisk ? (
              <span className="pw-chip pw-c-od">Risk</span>
            ) : (
              <span className="pw-chip pw-c-done">On Track</span>
            )}
          </div>
          <div className="pw-sub" style={{ marginTop: 10 }}>
            {isScheduleRisk
              ? `${overdueTasks.length} overdue task${overdueTasks.length === 1 ? "" : "s"}`
              : "All tasks on schedule"}
          </div>
        </div>

        {/* Project Duration (Replaced Pending Approvals card) */}
        <div className="pw-card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div className="pw-lbl">Project Duration</div>
          {duration.status === "not_set" ? (
            <div>
              <div className="pw-big" style={{ marginTop: 8, fontSize: 18, color: "#8C8580", fontWeight: 400 }}>
                Start date not set
              </div>
              <div className="pw-sub" style={{ marginTop: 8 }}>
                No start date configured
              </div>
            </div>
          ) : duration.status === "future" ? (
            <div>
              <div className="pw-big" style={{ marginTop: 8, fontSize: 20, color: "#7DD3FC" }}>
                {duration.displayMain}
              </div>
              <div className="pw-sub" style={{ marginTop: 8, color: "#8C8580" }}>
                Starts on {duration.formattedStartDate}
              </div>
            </div>
          ) : (
            <div>
              <div
                className="pw-big"
                style={{
                  marginTop: 8,
                  display: "flex",
                  alignItems: "baseline",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span>
                  {duration.years}{" "}
                  <span style={{ fontSize: 13, color: "#8C8580", fontWeight: 400 }}>
                    {duration.years === 1 ? "Year" : "Years"}
                  </span>
                </span>
                <span style={{ color: "#444" }}>·</span>
                <span>
                  {duration.days}{" "}
                  <span style={{ fontSize: 13, color: "#8C8580", fontWeight: 400 }}>
                    {duration.days === 1 ? "Day" : "Days"}
                  </span>
                </span>
              </div>
              <div
                className="pw-sub"
                style={{
                  marginTop: 8,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span style={{ fontFamily: "var(--font-mono, 'JetBrains Mono', monospace)", color: "#CFCAC4" }}>
                  {duration.totalDays} Total Days
                </span>
                <span style={{ color: "#8C8580" }}>Started {duration.formattedStartDate}</span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Milestone timeline */}
      <section className="pw-card">
        <div className="pw-lbl">Milestone timeline</div>
        {totalStages === 0 ? (
          <div style={{ padding: "24px 0", color: "#8c8c8c", fontSize: 13, textAlign: "center" }}>
            No milestones configured for this project.
          </div>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginTop: 18,
                overflowX: "auto",
                paddingBottom: 4,
              }}
            >
              {stages.map((stage, idx) => {
                const isCompleted = stage.status === "completed";
                const isCurrent = stage.id === project.currentStageId || idx === activeStageIndex;
                const isLast = idx === totalStages - 1;

                return (
                  <React.Fragment key={stage.id}>
                    <div
                      className={`pw-nd ${isCurrent ? "on" : isCompleted ? "completed" : ""}`}
                      title={stage.name}
                    >
                      {idx + 1}
                    </div>
                    {!isLast && (
                      <i className={`pw-ln ${isCompleted ? "active" : ""}`} />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
            <div className="pw-sub" style={{ marginTop: 12 }}>
              {currentStage
                ? `Milestone ${activeStageIndex + 1} · ${currentStage.name} · ${
                    currentStage.status === "completed"
                      ? "Completed"
                      : currentStage.status === "in_progress"
                      ? "In progress"
                      : "Upcoming"
                  }`
                : "Project Milestones"}
            </div>
          </>
        )}
      </section>

      {/* 3-Column Bottom Section with Equal Fixed Height & Independent Scrolling */}
      <section
        className="pw-g-3col"
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 12,
        }}
      >
        {/* Column 1: Upcoming deadlines */}
        <div
          className="pw-card pw-col-card"
          style={{
            height: 420,
            minHeight: 420,
            display: "flex",
            flexDirection: "column",
            padding: 0,
            overflow: "hidden",
          }}
        >
          {/* Header with compact filter control */}
          <div
            className="pw-hd"
            style={{
              flexShrink: 0,
              borderBottom: "1px solid #1D1D1D",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
            }}
          >
            <div className="pw-lbl" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Calendar size={13} style={{ color: "#8C8580" }} />
              Upcoming deadlines
            </div>
            <div
              role="radiogroup"
              aria-label="Deadline filter"
              style={{
                display: "inline-flex",
                background: "#0D0D0D",
                padding: 2,
                borderRadius: 8,
                border: "1px solid #2B2B2B",
              }}
            >
              <button
                type="button"
                role="radio"
                aria-checked={deadlineFilter === "week"}
                onClick={() => setDeadlineFilter("week")}
                style={{
                  padding: "4px 10px",
                  fontSize: 11,
                  fontWeight: 500,
                  borderRadius: 6,
                  background: deadlineFilter === "week" ? "#2B2B2B" : "transparent",
                  color: deadlineFilter === "week" ? "#F5F2EB" : "#8C8580",
                  border: 0,
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                Week
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={deadlineFilter === "month"}
                onClick={() => setDeadlineFilter("month")}
                style={{
                  padding: "4px 10px",
                  fontSize: 11,
                  fontWeight: 500,
                  borderRadius: 6,
                  background: deadlineFilter === "month" ? "#2B2B2B" : "transparent",
                  color: deadlineFilter === "month" ? "#F5F2EB" : "#8C8580",
                  border: 0,
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                Month
              </button>
            </div>
          </div>

          {/* Independently scrollable deadlines list */}
          <div className="pw-card-scroll" style={{ flex: 1, minHeight: 0 }}>
            {filteredDeadlines.length === 0 ? (
              <div
                style={{
                  height: "100%",
                  minHeight: 260,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "32px 18px",
                  color: "#8C8580",
                  fontSize: 13,
                  textAlign: "center",
                }}
              >
                <Clock size={22} style={{ margin: "0 auto 10px", opacity: 0.5, display: "block" }} />
                No deadlines scheduled for this {deadlineFilter}
              </div>
            ) : (
              filteredDeadlines.map((t) => {
                let dayStr = "—";
                let monStr = "—";
                let isOverdue = false;

                if (t.dueDate) {
                  try {
                    const taskDueStr = getDateInTimezone(t.dueDate, timeZone);
                    isOverdue = taskDueStr < todayStr;
                    const d = parseISO(t.dueDate);
                    if (!isNaN(d.getTime())) {
                      dayStr = format(d, "dd");
                      monStr = format(d, "MMM");
                    }
                  } catch {}
                }
                const stageName = stages.find((s) => s.id === t.stageId)?.name || "General Stage";

                return (
                  <div key={t.id} className="pw-row">
                    <div className={`pw-dt ${isOverdue ? "pw-dt-od" : ""}`}>
                      {dayStr}
                      <span>{monStr}</span>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 14,
                          color: "#FFFFFF",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{t.title}</span>
                        {isOverdue && (
                          <span
                            className="pw-chip pw-c-od"
                            style={{
                              fontSize: 9,
                              padding: "1px 6px",
                              lineHeight: "14px",
                              flexShrink: 0,
                            }}
                          >
                            Overdue
                          </span>
                        )}
                      </div>
                      <div className="pw-sub" style={{ marginTop: 2 }}>{stageName}</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Column 2: Recent activity */}
        <div
          className="pw-card pw-col-card"
          style={{
            height: 420,
            minHeight: 420,
            display: "flex",
            flexDirection: "column",
            padding: 0,
            overflow: "hidden",
          }}
        >
          {/* Header */}
          <div
            className="pw-hd"
            style={{
              flexShrink: 0,
              borderBottom: "1px solid #1D1D1D",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div className="pw-lbl">Recent activity</div>
            {isLogsLoading && (
              <RefreshCw size={12} className="pw-sub" style={{ animation: "spin 1s linear infinite" }} />
            )}
          </div>

          {/* Independently scrollable activity list */}
          <div className="pw-card-scroll" style={{ flex: 1, minHeight: 0 }}>
            {isLogsLoading && activityList.length === 0 ? (
              // Loading state
              <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
                {[1, 2, 3].map((i) => (
                  <div key={i} style={{ display: "flex", gap: 12, alignItems: "center" }}>
                    <div
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: "50%",
                        background: "#1A1A1A",
                      }}
                    />
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ width: "70%", height: 12, background: "#1A1A1A", borderRadius: 4 }} />
                      <div style={{ width: "40%", height: 10, background: "#141414", borderRadius: 3 }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : isLogsError && activityList.length === 0 ? (
              // Error state
              <div
                style={{
                  padding: "32px 18px",
                  textAlign: "center",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <AlertCircle size={20} color="#FF6B5E" />
                <div style={{ fontSize: 13, color: "#8C8580" }}>
                  Unable to load activity logs
                </div>
                <button
                  type="button"
                  onClick={() => refetchLogs()}
                  className="pw-fil on"
                  style={{ fontSize: 12, padding: "4px 12px", display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  <RefreshCw size={11} /> Retry
                </button>
              </div>
            ) : activityList.length === 0 ? (
              // Truthful empty state
              <div
                style={{
                  height: "100%",
                  minHeight: 260,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "32px 18px",
                  color: "#8C8580",
                  fontSize: 13,
                  textAlign: "center",
                }}
              >
                No activity logs recorded yet
                <div style={{ fontSize: 11, color: "#666", marginTop: 4 }}>
                  Actions taken on this project will appear here
                </div>
              </div>
            ) : (
              // Real populated logs list
              activityList.map((act) => {
                const actorName = act.user?.name || act.userName || "System";
                const initials =
                  act.user?.avatarInitials ||
                  (actorName !== "System"
                    ? actorName
                        .split(" ")
                        .map((n) => n[0])
                        .join("")
                        .slice(0, 2)
                        .toUpperCase()
                    : "SY");

                let timeAgo = "";
                let fullTimestamp = "";
                if (act.createdAt) {
                  try {
                    const parsed = parseISO(act.createdAt);
                    if (!isNaN(parsed.getTime())) {
                      timeAgo = formatDistanceToNow(parsed, { addSuffix: true });
                      fullTimestamp = format(parsed, "d MMM yyyy, HH:mm:ss");
                    }
                  } catch {}
                }

                const actionLower = (act.action || "default").toLowerCase();
                const chipClass = ["created", "completed", "updated", "assigned"].includes(actionLower)
                  ? actionLower
                  : "default";

                return (
                  <div key={act.id} className="pw-row" title={fullTimestamp}>
                    <div
                      className="pw-av"
                      style={{
                        background: act.user?.avatarColor ? `${act.user.avatarColor}20` : undefined,
                        borderColor: act.user?.avatarColor ? `${act.user.avatarColor}40` : undefined,
                        color: act.user?.avatarColor || undefined,
                      }}
                    >
                      {initials}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          color: "#EEEEEE",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span className={`pw-chip-act ${chipClass}`}>{act.action}</span>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                          {act.description || act.action}
                        </span>
                      </div>
                      <div
                        className="pw-sub"
                        style={{
                          marginTop: 3,
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 11,
                          color: "#8C8580",
                        }}
                      >
                        <span>{actorName}</span>
                        <span title={fullTimestamp}>{timeAgo}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Column 3: Team workload */}
        <div
          className="pw-card pw-col-card"
          style={{
            height: 420,
            minHeight: 420,
            display: "flex",
            flexDirection: "column",
            padding: 0,
            overflow: "hidden",
          }}
        >
          {/* Header */}
          <div
            className="pw-hd"
            style={{
              flexShrink: 0,
              borderBottom: "1px solid #1D1D1D",
            }}
          >
            <div className="pw-lbl">Team workload</div>
          </div>

          {/* Independently scrollable workload list */}
          <div className="pw-card-scroll" style={{ flex: 1, minHeight: 0 }}>
            {teamWorkload.length === 0 && !(workTime && extraTimeRows.length > 0) ? (
              <div
                style={{
                  height: "100%",
                  minHeight: 260,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "32px 18px",
                  color: "#8C8580",
                  fontSize: 13,
                  textAlign: "center",
                }}
              >
                No team members assigned
              </div>
            ) : (
              teamWorkload.map(({ member, tasksCount, percentage }) => {
                const initials = member.name
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase();

                return (
                  <div key={member.id} className="pw-row">
                    <div className="pw-av">{initials}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ fontSize: 14, color: "#FFFFFF" }}>{member.name}</span>
                      <div className="pw-bar" style={{ marginTop: 6 }}>
                        <i style={{ width: `${percentage}%` }} />
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <span className="pw-sub">{tasksCount} tasks</span>
                      {workTime && (
                        <div
                          data-testid="member-time"
                          style={{ fontSize: 12, color: (timeByUser.get(member.id) ?? 0) > 0 ? "#9FE8B5" : "#8C8580", marginTop: 2, fontVariantNumeric: "tabular-nums" }}
                          title="Time this person has spent on the project (share of the project total)"
                        >
                          {(timeByUser.get(member.id) ?? 0) > 0 ? `${formatWorkSeconds(timeByUser.get(member.id) ?? 0)} · ${formatTimeShare(timeByUser.get(member.id) ?? 0, workTime.totalSeconds)}` : "—"}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {/* Former members / the team lead with logged time, so the breakdown always adds up to the project total. */}
            {workTime && extraTimeRows.map((u) => (
              <div key={u.userId} className="pw-row">
                <div className="pw-av">{u.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 14, color: "#FFFFFF" }}>{u.name}</span>
                  {!u.isMember && <span className="pw-sub" style={{ marginLeft: 8 }}>no longer on the project</span>}
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <span className="pw-sub">{tasks.filter((t) => t.assigneeId === u.userId).length} tasks</span>
                  <div data-testid="member-time" style={{ fontSize: 12, marginTop: 2, color: u.seconds > 0 ? "#9FE8B5" : "#8C8580", fontVariantNumeric: "tabular-nums" }}>
                    {u.seconds > 0 ? `${formatWorkSeconds(u.seconds)} · ${formatTimeShare(u.seconds, workTime.totalSeconds)}` : "—"}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {workTime && (
            <div
              data-testid="project-time-total"
              style={{ flexShrink: 0, borderTop: "1px solid #1D1D1D", padding: "10px 18px", display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", fontSize: 12, color: "#8C8580" }}
            >
              <span>Total tracked time</span>
              <span style={{ color: "#9FE8B5", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{formatWorkSeconds(workTime.totalSeconds)}</span>
              {workTime.ignoredStaleSessions > 0 && (
                <span style={{ flexBasis: "100%", color: "#FFC38A" }}>
                  {workTime.ignoredStaleSessions} stale timer{workTime.ignoredStaleSessions === 1 ? "" : "s"} left running from an earlier day {workTime.ignoredStaleSessions === 1 ? "is" : "are"} not counted until resolved.
                </span>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
