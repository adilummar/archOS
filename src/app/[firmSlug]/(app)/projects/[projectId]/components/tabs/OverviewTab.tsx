"use client";

import React from "react";
import { format, parseISO, differenceInDays, formatDistanceToNow } from "date-fns";
import type { Project, Task, ProjectStage } from "@/lib/store/types";

interface OverviewTabProps {
  project: Project & {
    stages?: ProjectStage[];
    tasks?: Task[];
    teamLead?: { id: string; name: string; avatarInitials?: string | null; avatarColor?: string | null } | null;
    staffMembers?: Array<{
      user: { id: string; name: string; avatarInitials?: string | null; avatarColor?: string | null; role: string };
    }>;
    activityLogs?: Array<{
      id: string;
      action: string;
      description: string;
      createdAt: string;
      user?: { id: string; name: string; avatarInitials?: string | null; avatarColor?: string | null } | null;
    }>;
  };
}

function formatRelativeTime(dateStr?: string | null) {
  if (!dateStr) return "recently";
  try {
    return formatDistanceToNow(parseISO(dateStr), { addSuffix: true });
  } catch {
    return dateStr;
  }
}

export function OverviewTab({ project }: OverviewTabProps) {
  // 1. Milestone Timeline: defensive copy sorted by order ascending
  const stages = [...(project.stages || [])].sort((a, b) => a.order - b.order);
  const tasks = project.tasks || [];
  const activityLogs = project.activityLogs || [];

  // Metrics calculation
  const totalTasks = tasks.length;
  const doneTasks = tasks.filter(
    (t) => t.status === "completed" || t.status === "done" || t.status === "approved"
  ).length;
  const progressPercent = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

  // Current stage / milestone
  const currentStage =
    stages.find((s) => s.id === project.currentStageId) ||
    stages.find((s) => s.status === "in_progress") ||
    stages[0];

  // Schedule / Overdue calculation (handles completed projects cleanly)
  const isProjectCompleted = project.status === "completed";
  const daysToDeadline = project.expectedEndDate
    ? differenceInDays(parseISO(project.expectedEndDate), new Date())
    : null;

  const isOverdue = !isProjectCompleted && daysToDeadline !== null && daysToDeadline < 0;

  // Pending review / approvals
  const pendingApprovalsCount = tasks.filter(
    (t) =>
      t.status === "submitted_for_review" ||
      t.status === "review" ||
      t.approvalStatus === "pending"
  ).length;

  // Upcoming deadlines (tasks with due dates, sorted nearest first)
  const tasksWithDueDates = tasks
    .filter((t) => t.dueDate && t.status !== "completed" && t.status !== "done" && t.status !== "approved")
    .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime())
    .slice(0, 5);

  // 2. Team Workload
  const teamUsersMap = new Map<
    string,
    { id: string; name: string; avatarInitials?: string | null; avatarColor?: string | null; role: string }
  >();

  if (project.teamLead) {
    teamUsersMap.set(project.teamLead.id, {
      id: project.teamLead.id,
      name: project.teamLead.name,
      avatarInitials: project.teamLead.avatarInitials,
      avatarColor: project.teamLead.avatarColor,
      role: "Lead Architect",
    });
  }

  if (project.staffMembers) {
    for (const sm of project.staffMembers) {
      if (sm.user && !teamUsersMap.has(sm.user.id)) {
        teamUsersMap.set(sm.user.id, {
          id: sm.user.id,
          name: sm.user.name,
          avatarInitials: sm.user.avatarInitials,
          avatarColor: sm.user.avatarColor,
          role: sm.user.role || "Team member",
        });
      }
    }
  }

  const workloadByMember = Array.from(teamUsersMap.values()).map((user) => {
    const memberTasks = tasks.filter((t) => t.assigneeId === user.id);
    const activeMemberTasks = memberTasks.filter(
      (t) => t.status !== "completed" && t.status !== "done" && t.status !== "approved"
    );
    return {
      user,
      total: memberTasks.length,
      active: activeMemberTasks.length,
    };
  });

  return (
    <div
      id="tabpanel-overview"
      role="tabpanel"
      aria-labelledby="tab-overview"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        fontFamily: "var(--font-sans)",
      }}
    >
      {/* ── 1. Top Metric Row (4 Cards) ── */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 12,
        }}
      >
        {/* Progress Card */}
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 8, fontWeight: 500 }}>
            Overall Progress
          </div>
          <div style={{ fontSize: 26, fontWeight: 400, color: "#FFFFFF", lineHeight: 1.1, marginBottom: 8 }}>
            {progressPercent}%
          </div>
          <div style={{ fontSize: 12, color: "#CFCAC4" }}>
            {doneTasks} of {totalTasks} tasks complete
          </div>
          {/* Progress track */}
          <div className="bar" style={{ marginTop: 12, height: 4, backgroundColor: "rgba(0, 0, 0, 0.35)", borderRadius: 2, overflow: "hidden" }}>
            <div
              style={{
                height: "100%",
                width: `${progressPercent}%`,
                backgroundColor: "#6FDC95",
                borderRadius: 2,
                transition: "width 0.3s ease",
              }}
            />
          </div>
        </div>

        {/* Current Milestone Card */}
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 8, fontWeight: 500 }}>
            Current Milestone
          </div>
          <div
            style={{
              fontSize: 16,
              fontWeight: 500,
              color: "#FFFFFF",
              lineHeight: 1.3,
              marginBottom: 8,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {currentStage?.name || "None active"}
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 99,
                backgroundColor: "rgba(111, 220, 149, 0.15)",
                color: "#6FDC95",
                fontWeight: 500,
              }}
            >
              In Progress
            </span>
          </div>
        </div>

        {/* Schedule Card */}
        <div className="t" style={{ padding: 18 }}>
          <div
            style={{
              fontSize: 11,
              textTransform: "uppercase",
              letterSpacing: "0.07em",
              color: isProjectCompleted ? "#6FDC95" : isOverdue ? "#FF8A3D" : "#CFCAC4",
              marginBottom: 8,
              fontWeight: 500,
            }}
          >
            Schedule
          </div>
          <div
            style={{
              fontSize: isProjectCompleted ? 20 : 26,
              fontWeight: 400,
              color: isProjectCompleted ? "#6FDC95" : isOverdue ? "#FF8A3D" : "#FFFFFF",
              lineHeight: 1.1,
              marginBottom: 8,
            }}
          >
            {isProjectCompleted
              ? "Completed"
              : daysToDeadline !== null
              ? isOverdue
                ? `${Math.abs(daysToDeadline)}d`
                : `${daysToDeadline}d`
              : "—"}
          </div>
          <div style={{ fontSize: 12, color: isProjectCompleted ? "#6FDC95" : isOverdue ? "#FF8A3D" : "#CFCAC4" }}>
            {isProjectCompleted
              ? "Project completed"
              : daysToDeadline !== null
              ? isOverdue
                ? "Overdue deadline"
                : "Remaining to deadline"
              : "No deadline defined"}
          </div>
        </div>

        {/* Approvals Card */}
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 8, fontWeight: 500 }}>
            Pending Review
          </div>
          <div style={{ fontSize: 26, fontWeight: 400, color: pendingApprovalsCount > 0 ? "#FFA64D" : "#FFFFFF", lineHeight: 1.1, marginBottom: 8 }}>
            {pendingApprovalsCount}
          </div>
          <div style={{ fontSize: 12, color: "#CFCAC4" }}>
            Tasks awaiting sign-off
          </div>
        </div>
      </div>

      {/* ── 2. Milestone Timeline ── */}
      <div className="t" style={{ padding: 20 }}>
        <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 16, fontWeight: 500 }}>
          Milestone Timeline
        </div>

        {stages.length === 0 ? (
          <div style={{ fontSize: 13, color: "#9E9891", fontStyle: "italic", padding: "12px 0" }}>
            No milestones configured for this project.
          </div>
        ) : (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              overflowX: "auto",
              paddingBottom: 10,
              gap: 0,
            }}
          >
            {stages.map((stage, idx) => {
              const isCurrent = stage.id === currentStage?.id;
              const isCompleted = stage.status === "completed";
              const isLast = idx === stages.length - 1;

              return (
                <div
                  key={stage.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    flex: isLast ? "0 0 auto" : 1,
                    minWidth: 120,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
                    {/* Node circle */}
                    <div
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: "50%",
                        backgroundColor: isCurrent ? "#1E2A22" : isCompleted ? "rgba(111, 220, 149, 0.15)" : "rgba(0, 0, 0, 0.35)",
                        border: `2px solid ${isCurrent ? "#6FDC95" : isCompleted ? "#6FDC95" : "rgba(255, 255, 255, 0.1)"}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: isCurrent || isCompleted ? "#6FDC95" : "#9E9891",
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      {idx + 1}
                    </div>
                    {/* Stage Name */}
                    <span
                      style={{
                        fontSize: 12,
                        color: isCurrent ? "#FFFFFF" : "#CFCAC4",
                        fontWeight: isCurrent ? 500 : 400,
                        textAlign: "center",
                        maxWidth: 90,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                      title={stage.name}
                    >
                      {stage.name}
                    </span>
                  </div>

                  {/* Connecting track */}
                  {!isLast && (
                    <div
                      style={{
                        flex: 1,
                        height: 2,
                        backgroundColor: isCompleted ? "#6FDC95" : "rgba(255, 255, 255, 0.1)",
                        margin: "0 8px 24px 8px",
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── 3. Bottom 3-Column Grid (Deadlines, Workload, Project Details) ── */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: 12,
        }}
        className="pw-grid-collapse"
      >
        {/* Deadlines Column */}
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 14, fontWeight: 500 }}>
            Upcoming Deadlines
          </div>
          {tasksWithDueDates.length === 0 ? (
            <div style={{ fontSize: 13, color: "#9E9891", fontStyle: "italic", padding: "16px 0" }}>
              No upcoming task deadlines scheduled.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {tasksWithDueDates.map((task) => {
                const daysDiff = differenceInDays(parseISO(task.dueDate!), new Date());
                const taskOverdue = daysDiff < 0;
                return (
                  <div
                    key={task.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "8px 0",
                      borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13,
                          color: "#FFFFFF",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {task.title}
                      </div>
                      <div style={{ fontSize: 11, color: taskOverdue ? "#FF8A3D" : "#CFCAC4" }}>
                        Due {format(parseISO(task.dueDate!), "dd MMM")}
                        {taskOverdue ? ` (${Math.abs(daysDiff)}d overdue)` : ""}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Workload Column */}
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 14, fontWeight: 500 }}>
            Team Workload
          </div>
          {workloadByMember.length === 0 ? (
            <div style={{ fontSize: 13, color: "#9E9891", fontStyle: "italic", padding: "16px 0" }}>
              No team members assigned yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {workloadByMember.map(({ user, active }) => (
                <div
                  key={user.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 0",
                    borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: "50%",
                        backgroundColor: "#1E2A22",
                        border: "1px solid rgba(111, 220, 149, 0.3)",
                        color: "#9FE8B5",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 11,
                        fontWeight: 500,
                      }}
                    >
                      {user.avatarInitials || user.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontSize: 13, color: "#FFFFFF" }}>{user.name}</div>
                      <div style={{ fontSize: 11, color: "#CFCAC4", textTransform: "capitalize" }}>
                        {user.role}
                      </div>
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: "#CFCAC4" }}>
                    <span style={{ color: active > 0 ? "#FFFFFF" : "#CFCAC4", fontWeight: 500 }}>
                      {active}
                    </span>{" "}
                    active tasks
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Activity Column */}
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 14, fontWeight: 500 }}>
            Recent Activity
          </div>
          {activityLogs.length === 0 ? (
            <div style={{ fontSize: 13, color: "#9E9891", fontStyle: "italic", padding: "16px 0" }}>
              No recent activity recorded for this project.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {activityLogs.map((activity) => (
                <div
                  key={activity.id}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                    padding: "8px 0",
                    borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
                  }}
                >
                  <div
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: "50%",
                      backgroundColor: "rgba(0, 0, 0, 0.35)",
                      border: "1px solid rgba(255, 255, 255, 0.08)",
                      color: "#CFCAC4",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 10,
                      fontWeight: 500,
                      flexShrink: 0,
                      marginTop: 2,
                    }}
                  >
                    {activity.user
                      ? activity.user.avatarInitials || activity.user.name.slice(0, 2).toUpperCase()
                      : "—"}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 12, color: "#FFFFFF", lineHeight: 1.4 }}>
                      {activity.description}
                    </div>
                    <div style={{ fontSize: 11, color: "#9E9891", marginTop: 3 }}>
                      {activity.user ? `${activity.user.name} · ` : ""}
                      {formatRelativeTime(activity.createdAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
