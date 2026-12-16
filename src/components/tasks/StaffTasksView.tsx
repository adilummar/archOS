"use client";

import { taskPriorityLabel } from "@/lib/task-priority";
import { useMemo, useState } from "react";
import { format, isPast, parseISO } from "date-fns";
import { CheckSquare, Search } from "lucide-react";
import { Task, Project, User } from "@/lib/store/types";
import { getSubtaskProgress, isTaskInProgress, getTaskActionState } from "@/lib/task-utils";
import { isOverviewInProgress } from "@/lib/task-overview";
import { RevisionChip } from "@/components/tasks/TaskActionIndicator";

export default function StaffTasksView({
  tasks,
  projects,
  users,
  onTaskClick,
}: {
  tasks: Task[];
  projects: Project[];
  users: User[];
  onTaskClick: (id: string) => void;
}) {
  const [taskFilter, setTaskFilter] = useState<"all" | "in_progress" | "overdue" | "done">("all");
  const [search, setSearch] = useState("");

  const counts = useMemo(() => {
    const now = new Date();
    return {
      all: tasks.length,
      in_progress: tasks.filter((t) => isOverviewInProgress(t)).length,
      overdue: tasks.filter((t) => !["completed", "done", "approved"].includes(t.status) && t.dueDate && parseISO(t.dueDate) < now).length,
      done: tasks.filter((t) => ["completed", "done", "approved"].includes(t.status)).length,
    };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    let result = tasks;
    const now = new Date();

    if (taskFilter === "in_progress") {
      result = result.filter((t) => isOverviewInProgress(t));
    } else if (taskFilter === "overdue") {
      result = result.filter((t) => !["completed", "done", "approved"].includes(t.status) && t.dueDate && parseISO(t.dueDate) < now);
    } else if (taskFilter === "done") {
      result = result.filter((t) => ["completed", "done", "approved"].includes(t.status));
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          projects.find((p) => p.id === t.projectId)?.name.toLowerCase().includes(q)
      );
    }

    return result.sort((a, b) => {
      const aOverdue = (a.dueDate ? isPast(parseISO(a.dueDate)) : false) && !["completed", "done", "approved"].includes(a.status);
      const bOverdue = (b.dueDate ? isPast(parseISO(b.dueDate)) : false) && !["completed", "done", "approved"].includes(b.status);
      if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
      return (a.dueDate || "").localeCompare(b.dueDate || "");
    });
  }, [tasks, projects, taskFilter, search]);

  const milestoneGroups = useMemo(() => {
    const groups: Record<string, {
      id: string;
      name: string;
      project: string;
      projectId: string;
      dueDate?: string;
      tasks: Task[];
    }> = {};

    for (const t of filteredTasks) {
      const project = projects.find((p) => p.id === t.projectId) || (t as any).project;
      const stage = project?.stages?.find((s: any) => s.id === t.stageId) || (t as any).stage;
      const projectName = project?.name || "General Project";
      const stageName = stage?.name || "Milestone Tasks";
      const groupKey = `${t.projectId || projectName}_${t.stageId || stageName}`;

      if (!groups[groupKey]) {
        groups[groupKey] = {
          id: groupKey,
          name: stageName,
          project: projectName,
          projectId: t.projectId,
          dueDate: t.dueDate,
          tasks: [],
        };
      }
      groups[groupKey].tasks.push(t);
    }
    return Object.values(groups);
  }, [filteredTasks, projects]);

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
      <div aria-hidden="true" className="obsidian-glow" />

      <div
        style={{
          position: "relative",
          zIndex: 1,
          padding: "24px 32px 48px 32px",
          maxWidth: 1400,
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
          <div>
            <h1 style={{ margin: "0 0 4px", fontSize: 26, fontWeight: 500, color: "#FFFFFF", letterSpacing: "-0.01em" }}>
              My Tasks
            </h1>
            <p style={{ margin: 0, color: "#CFCAC4", fontSize: 13, fontWeight: 400 }}>
              Personal assignments · active deliverables · time allocation
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              style={{
                fontSize: 12,
                color: "#CFCAC4",
                background: "rgba(255, 255, 255, 0.08)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: 99,
                padding: "6px 14px",
                fontFamily: "var(--font-mono)",
                fontWeight: 500,
              }}
            >
              {filteredTasks.length} {filteredTasks.length === 1 ? "task" : "tasks"}
            </span>
          </div>
        </div>

        {/* Filter Controls */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* 1. Primary Pill Filters */}
          <div className="staff-flex-row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("all")}
              style={{
                color: taskFilter === "all" ? "#6FDC95" : "#CFCAC4",
                borderColor: taskFilter === "all" ? "#6FDC95" : "#2B2B2B",
                background: taskFilter === "all" ? "rgba(111, 220, 149, 0.12)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              All {counts.all}
            </button>

            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("in_progress")}
              style={{
                color: taskFilter === "in_progress" ? "#7DD3FC" : "#8C877D",
                borderColor: taskFilter === "in_progress" ? "#7DD3FC" : "#2B2B2B",
                background: taskFilter === "in_progress" ? "rgba(125, 211, 252, 0.15)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              In progress {counts.in_progress}
            </button>

            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("overdue")}
              style={{
                color: taskFilter === "overdue" ? "#FF9A8F" : "#8C877D",
                borderColor: taskFilter === "overdue" ? "#FF9A8F" : "#2B2B2B",
                background: taskFilter === "overdue" ? "rgba(255, 154, 143, 0.15)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              Overdue {counts.overdue}
            </button>

            <button
              type="button"
              className="staff-pill"
              onClick={() => setTaskFilter("done")}
              style={{
                color: taskFilter === "done" ? "#9FE8B5" : "#8C877D",
                borderColor: taskFilter === "done" ? "#9FE8B5" : "#2B2B2B",
                background: taskFilter === "done" ? "rgba(159, 232, 181, 0.15)" : "transparent",
                cursor: "pointer",
                minHeight: 38,
                padding: "6px 16px",
              }}
            >
              Done {counts.done}
            </button>
          </div>

          {/* 2. Search */}
          <div style={{ position: "relative", width: 260 }}>
            <Search
              size={14}
              style={{
                position: "absolute",
                left: 12,
                top: "50%",
                transform: "translateY(-50%)",
                color: "#8A8580",
              }}
            />
            <input
              type="text"
              placeholder="Search my tasks..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                padding: "8px 14px 8px 34px",
                border: "1px solid #2B2B2B",
                borderRadius: 8,
                width: "100%",
                fontSize: 13,
                background: "#0D0D0D",
                color: "#FFFFFF",
                height: 38,
                boxSizing: "border-box",
                fontFamily: "var(--font-sans)",
                outline: "none",
              }}
            />
          </div>
        </div>

        {/* Grouped Milestone Cards */}
        {milestoneGroups.length === 0 ? (
          <div
            className="staff-card"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "64px 24px",
              gap: 12,
              textAlign: "center",
              color: "#8C877D",
            }}
          >
            <CheckSquare size={40} strokeWidth={1} opacity={0.4} />
            <p style={{ margin: 0, fontWeight: 500, color: "#FFFFFF", fontSize: 15 }}>No tasks found in this view</p>
            <p style={{ margin: 0, fontSize: 13, color: "#8C877D" }}>Clear your search or select a different filter.</p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {milestoneGroups.map((group) => (
              <div key={group.id} className="staff-card" style={{ overflow: "hidden" }}>
                {/* Milestone Card Header */}
                <div
                  className="staff-flex-row"
                  style={{
                    justifyContent: "space-between",
                    padding: "14px 20px",
                    background: "rgba(0, 0, 0, 0.25)",
                  }}
                >
                  <b style={{ color: "#F5F2EB", fontSize: 14 }}>
                    {group.project} · {group.name}
                  </b>
                  <span style={{ fontSize: 12, color: "#8C877D" }}>
                    {group.tasks.length} task{group.tasks.length !== 1 ? "s" : ""}
                    {group.dueDate ? ` · due ${format(parseISO(group.dueDate), "MMM d")}` : ""}
                  </span>
                </div>

                {/* Horizontal Scroll Wrapper */}
                <div style={{ overflowX: "auto" }}>
                  {/* Header Columns */}
                  <div
                    className="staff-grid m-hide"
                    style={{
                      gridTemplateColumns: "1fr 160px 100px 100px 130px 150px",
                      padding: "8px 20px",
                      fontSize: 11,
                      fontWeight: 600,
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      color: "#8C877D",
                      background: "rgba(0, 0, 0, 0.12)",
                      borderTop: "1px solid #2B2B2B",
                      minWidth: 780,
                    }}
                  >
                    <div>Task</div>
                    <div>Project</div>
                    <div>Due Date</div>
                    <div>Priority</div>
                    <div>Status</div>
                    <div>Progress</div>
                  </div>

                  {/* Task Rows */}
                  {group.tasks.map((task) => {
                    const isDone = ["done", "completed", "approved"].includes(task.status);
                    const isOverdue = !isDone && task.dueDate && parseISO(task.dueDate) < new Date();
                    const priorityColor =
                      task.priority === "high"
                        ? "#FF9A8F"
                        : task.priority === "normal" || (task.priority as string) === "medium"
                        ? "#FFC38A"
                        : "#8C877D";
                    const statusColor =
                      isDone
                        ? "#9FE8B5"
                        : isOverdue
                        ? "#FF9A8F"
                        : isTaskInProgress(task.status)
                        ? "#7DD3FC"
                        : task.status === "submitted_for_review" || task.status === "review"
                        ? "#FFA64D"
                        : task.status === "revision_requested"
                        ? "#D9A15B"
                        : "#8C877D";
                    const actionState = getTaskActionState(task.status);
                    const statusLabel =
                      isDone
                        ? "Done"
                        : isOverdue
                        ? "Overdue"
                        : isTaskInProgress(task.status)
                        ? "In progress"
                        : task.status === "submitted_for_review" || task.status === "review"
                        ? "In Review"
                        : task.status === "blocked"
                        ? "Blocked"
                        : task.status === "revision_requested"
                        ? "Rework Required"
                        : "Not Started";

                    const { total: subtaskTotal, done: completedSubtasks } = getSubtaskProgress(task);
                    const pct = isDone
                      ? 100
                      : subtaskTotal > 0
                      ? Math.round((completedSubtasks / subtaskTotal) * 100)
                      : isTaskInProgress(task.status)
                      ? 60
                      : 30;

                    return (
                      <div
                        key={task.id}
                        onClick={() => onTaskClick(task.id)}
                        className="staff-grid hover:bg-white/[0.03] m-task"
                        style={{
                          gridTemplateColumns: "1fr 160px 100px 100px 130px 150px",
                          padding: "12px 20px",
                          borderTop: "1px solid #2B2B2B",
                          alignItems: "center",
                          cursor: "pointer",
                          transition: "background 0.15s ease",
                          minWidth: 780,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 500, color: "#F5F2EB", fontSize: 13 }}>
                            {task.title}
                            {task.revisionCount ? (
                              <span style={{ marginLeft: 8, verticalAlign: "middle" }}>
                                <RevisionChip count={task.revisionCount} />
                              </span>
                            ) : null}
                          </div>
                          {task.isBlocked && (
                            <div style={{ fontSize: 11, color: "#FF9A8F", fontWeight: 500, marginTop: 2 }}>
                              Blocked{task.blockedReason ? `: ${task.blockedReason}` : ""}
                            </div>
                          )}
                          {subtaskTotal > 0 && (
                            <div style={{ fontSize: 11, color: "#8C877D", marginTop: 2 }}>
                              {completedSubtasks}/{subtaskTotal} subtasks
                            </div>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: "#8C877D" }}>
                          {group.project}
                        </div>
                        <div className="staff-mono" style={{ fontSize: 12, color: isOverdue ? "#FF9A8F" : "#8C877D" }}>
                          {task.dueDate ? format(parseISO(task.dueDate), "MMM d") : "—"}
                        </div>
                        <div>
                          <span
                            className="staff-pill"
                            style={{
                              color: priorityColor,
                              borderColor: `${priorityColor}44`,
                              background: `${priorityColor}15`,
                              textTransform: "capitalize",
                              fontSize: 11,
                              minHeight: 28,
                              padding: "2px 10px",
                            }}
                          >
                            {taskPriorityLabel(task.priority)}
                          </span>
                        </div>
                        <div>
                          <span
                            className="staff-pill"
                            style={{
                              color: statusColor,
                              borderColor: `${statusColor}44`,
                              background: `${statusColor}15`,
                              fontSize: 11,
                              minHeight: 28,
                              padding: "2px 10px",
                            }}
                          >
                            {statusLabel}
                          </span>
                          {!isDone && actionState.owner !== "none" && (
                            <div style={{ fontSize: 10, color: "#8C877D", marginTop: 3 }}>{actionState.ownerLabel}</div>
                          )}
                        </div>
                        <div className="staff-flex-row" style={{ gap: 8 }}>
                          <div className="staff-bar-track" style={{ background: "#242424" }}>
                            <i style={{ width: `${pct}%`, background: statusColor }} />
                          </div>
                          <span className="staff-mono" style={{ fontSize: 12, color: "#CFCAC4" }}>
                            {pct}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
