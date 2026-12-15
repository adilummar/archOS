"use client";

import React, { useState, useEffect } from "react";
import { format, parseISO } from "date-fns";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { TaskDrawer } from "@/components/drawers/TaskDrawer";
import type { Project, Task, ProjectStage } from "@/lib/store/types";
import { isTaskInProgress, isTaskCompleted } from "@/lib/task-utils";
import { isOverviewInProgress } from "@/lib/task-overview";
import { ClientRevisionTaskBadge } from "@/components/tasks/TaskActionIndicator";

interface TaskTabProps {
  project: Project & {
    stages?: ProjectStage[];
    tasks?: Task[];
    staffMembers?: Array<{
      user: { id: string; name: string; avatarInitials: string; avatarColor: string; role: string };
    }>;
  };
}

export function TaskTab({ project }: TaskTabProps) {
  const stages = project.stages || [];
  const tasks = project.tasks || [];

  const currentStageId =
    project.currentStageId ||
    stages.find((s) => s.status === "in_progress")?.id ||
    stages[0]?.id;

  const [expandedStageIds, setExpandedStageIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (currentStageId) {
      initial.add(currentStageId);
    }
    return initial;
  });

  const [hasUserToggled, setHasUserToggled] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (!hasUserToggled && currentStageId && expandedStageIds.size === 0) {
      setExpandedStageIds(new Set([currentStageId]));
    }
  }, [currentStageId, hasUserToggled, expandedStageIds.size]);

  const toggleStage = (stageId: string) => {
    setHasUserToggled(true);
    setExpandedStageIds((prev) => {
      const next = new Set(prev);
      if (next.has(stageId)) {
        next.delete(stageId);
      } else {
        next.add(stageId);
      }
      return next;
    });
  };

  const totalTasks = tasks.length;
  const completedTasks = tasks.filter(
    (t) => isTaskCompleted(t.status)
  ).length;
  // the count uses the shared definition (in progress and NOT blocked); the per-row badge below stays a status presentation
  const inProgressTasks = tasks.filter((t) => isOverviewInProgress(t)).length;
  const inReviewTasks = tasks.filter(
    (t) => t.status === "submitted_for_review" || t.status === "review"
  ).length;

  return (
    <div
      id="tabpanel-task"
      role="tabpanel"
      aria-labelledby="tab-task"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        fontFamily: "var(--font-sans)",
      }}
    >
      {/* ── 1. Task Metrics Strip ── */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
          gap: 12,
        }}
      >
        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 6, fontWeight: 500 }}>
            Total Tasks
          </div>
          <div style={{ fontSize: 26, fontWeight: 400, color: "#FFFFFF", lineHeight: 1.1 }}>
            {totalTasks}
          </div>
        </div>

        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 6, fontWeight: 500 }}>
            Completed
          </div>
          <div style={{ fontSize: 26, fontWeight: 400, color: "#6FDC95", lineHeight: 1.1 }}>
            {completedTasks}
          </div>
        </div>

        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 6, fontWeight: 500 }}>
            In Progress
          </div>
          <div style={{ fontSize: 26, fontWeight: 400, color: "#FFA64D", lineHeight: 1.1 }}>
            {inProgressTasks}
          </div>
        </div>

        <div className="t" style={{ padding: 18 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", marginBottom: 6, fontWeight: 500 }}>
            In Review
          </div>
          <div style={{ fontSize: 26, fontWeight: 400, color: "#FFFFFF", lineHeight: 1.1 }}>
            {inReviewTasks}
          </div>
        </div>
      </div>

      {/* ── 2. Milestone → Task Hierarchy ── */}
      <div className="t" style={{ padding: 20 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 16,
          }}
        >
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.07em", color: "#CFCAC4", fontWeight: 500 }}>
            Milestones & Tasks
          </div>
          <div style={{ fontSize: 12, color: "#CFCAC4" }}>
            {stages.length} Milestones · {totalTasks} Tasks
          </div>
        </div>

        {stages.length === 0 ? (
          <div style={{ fontSize: 13, color: "#9E9891", fontStyle: "italic", padding: "16px 0" }}>
            No milestones or tasks created yet for this project.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {stages.map((stage, idx) => {
              const stageTasks = tasks.filter((t) => t.stageId === stage.id);
              const stageDone = stageTasks.filter(
                (t) => t.status === "completed" || t.status === "done" || t.status === "approved"
              ).length;
              const isCurrent = stage.id === project.currentStageId || stage.status === "in_progress";
              const isExpanded = expandedStageIds.has(stage.id);

              return (
                <div
                  key={stage.id}
                  style={{
                    backgroundColor: isCurrent ? "#1E2A22" : "rgba(0, 0, 0, 0.22)",
                    border: `1px solid ${isCurrent ? "rgba(111, 220, 149, 0.3)" : "rgba(255, 255, 255, 0.06)"}`,
                    borderRadius: 10,
                    overflow: "hidden",
                  }}
                >
                  {/* Milestone Header Strip */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    aria-controls={`milestone-tasks-${stage.id}`}
                    onClick={() => toggleStage(stage.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleStage(stage.id);
                      }
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "12px 16px",
                      gap: 12,
                      cursor: "pointer",
                      userSelect: "none",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      {/* Milestone Number Badge */}
                      <div
                        style={{
                          width: 34,
                          height: 26,
                          borderRadius: 6,
                          background: isCurrent ? "linear-gradient(160deg, #2F7556 0%, #25563F 100%)" : "rgba(255, 255, 255, 0.08)",
                          color: isCurrent ? "#FFFFFF" : "#CFCAC4",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 12,
                          fontWeight: 500,
                          flexShrink: 0,
                        }}
                      >
                        {String(idx + 1).padStart(2, "0")}
                      </div>

                      <div>
                        <div style={{ fontSize: 14, fontWeight: 500, color: "#FFFFFF" }}>
                          {stage.name}
                        </div>
                        <div style={{ fontSize: 11, color: "#CFCAC4" }}>
                          {stageDone} of {stageTasks.length} tasks completed
                        </div>
                        {stage.waitingForPayment && (
                          <div
                            role="status"
                            title="This stage opens when Admin or Accounts mark the client's payment as paid. Its tasks cannot be started until then."
                            style={{ marginTop: 4, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "#FFC38A", background: "rgba(255,166,77,0.14)", borderRadius: 99, padding: "2px 8px" }}
                          >
                            <span aria-hidden="true">🔒</span> Waiting for payment
                          </div>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "2px 8px",
                          borderRadius: 99,
                          border: `1px solid ${
                            stage.status === "completed"
                              ? "rgba(111, 220, 149, 0.3)"
                              : isCurrent
                              ? "rgba(255, 166, 77, 0.3)"
                              : "rgba(255, 255, 255, 0.08)"
                          }`,
                          color:
                            stage.status === "completed"
                              ? "#6FDC95"
                              : isCurrent
                              ? "#FFA64D"
                              : "#CFCAC4",
                        }}
                      >
                        {stage.status === "completed"
                          ? "Done"
                          : isCurrent
                          ? "In Progress"
                          : "Upcoming"}
                      </span>
                      <button
                        type="button"
                        aria-label={isExpanded ? `Collapse ${stage.name}` : `Expand ${stage.name}`}
                        aria-expanded={isExpanded}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleStage(stage.id);
                        }}
                        style={{
                          background: "transparent",
                          border: "none",
                          padding: 4,
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: "#9E9891",
                          borderRadius: 4,
                        }}
                      >
                        <ChevronDown
                          size={16}
                          color="#9E9891"
                          style={{
                            transform: isExpanded ? "rotate(0deg)" : "rotate(-90deg)",
                            transition: "transform 0.15s ease",
                          }}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Tasks List within Milestone */}
                  {isExpanded && stageTasks.length > 0 && (
                    <div id={`milestone-tasks-${stage.id}`} style={{ borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
                      {stageTasks.map((task) => {
                        const isDone = isTaskCompleted(task.status);
                        const isInProgress =
                          isTaskInProgress(task.status);
                        const isReview =
                          task.status === "submitted_for_review" || task.status === "review";

                        const statusText = isDone
                          ? "Done"
                          : isInProgress
                          ? "In Progress"
                          : isReview
                          ? "In Review"
                          : task.status === "revision_requested"
                          ? "Rework Required"
                          : "Upcoming";

                        const statusColor = isDone
                          ? "#6FDC95"
                          : isInProgress
                          ? "#FFA64D"
                          : isReview
                          ? "#9FE8B5"
                          : "#CFCAC4";

                        const statusBorder = isDone
                          ? "rgba(111, 220, 149, 0.3)"
                          : isInProgress
                          ? "rgba(255, 166, 77, 0.3)"
                          : isReview
                          ? "rgba(111, 220, 149, 0.3)"
                          : "rgba(255, 255, 255, 0.08)";

                        const assignee = (project.staffMembers || []).find(
                          (m) => m.user?.id === task.assigneeId
                        )?.user;

                        return (
                          <div
                            key={task.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedTaskId(task.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedTaskId(task.id);
                              }
                            }}
                            style={{
                              display: "grid",
                              gridTemplateColumns: "28px 1fr 112px 40px 84px 28px",
                              alignItems: "center",
                              gap: 12,
                              padding: "10px 16px",
                              borderTop: "1px solid rgba(255, 255, 255, 0.04)",
                              cursor: "pointer",
                              transition: "background 0.15s ease",
                            }}
                            onMouseEnter={(e) => {
                              (e.currentTarget as HTMLDivElement).style.backgroundColor = "rgba(255, 255, 255, 0.04)";
                            }}
                            onMouseLeave={(e) => {
                              (e.currentTarget as HTMLDivElement).style.backgroundColor = "transparent";
                            }}
                          >
                            {/* Circular Checkbox */}
                            <div
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                width: 18,
                                height: 18,
                                borderRadius: "50%",
                                backgroundColor: isDone ? "#6FDC95" : "transparent",
                                border: `1.5px solid ${isDone ? "#6FDC95" : isInProgress ? "#FFA64D" : "rgba(255, 255, 255, 0.2)"}`,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              {isDone && <Check size={11} strokeWidth={3} color="#080808" />}
                              {isInProgress && !isDone && (
                                <div
                                  style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: "50%",
                                    backgroundColor: "#FFA64D",
                                  }}
                                />
                              )}
                            </div>

                            {/* Task Title */}
                            <div
                              style={{
                                fontSize: 13,
                                color: isDone ? "#9E9891" : "#FFFFFF",
                                textDecoration: isDone ? "line-through" : "none",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {task.title}
                            </div>

                            {/* Status Chip */}
                            <div>
                              <span
                                style={{
                                  display: "inline-block",
                                  fontSize: 11,
                                  padding: "2px 8px",
                                  borderRadius: 99,
                                  border: `1px solid ${statusBorder}`,
                                  color: statusColor,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {statusText}
                              </span>
                              {/* Completed stays "Done"; an open client revision is a separate overlay */}
                              <ClientRevisionTaskBadge taskId={task.id} status={task.status} compact />
                            </div>

                            {/* Assignee Avatar */}
                            <div
                              style={{
                                width: 26,
                                height: 26,
                                borderRadius: "50%",
                                backgroundColor: "#1E2A22",
                                border: "1px solid rgba(111, 220, 149, 0.3)",
                                color: "#9FE8B5",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: 10,
                                fontWeight: 500,
                                flexShrink: 0,
                              }}
                              title={assignee ? assignee.name : "Unassigned"}
                            >
                              {assignee
                                ? assignee.avatarInitials || assignee.name.slice(0, 2).toUpperCase()
                                : "—"}
                            </div>

                            {/* Due Date */}
                            <div
                              style={{
                                fontSize: 11,
                                color: "#CFCAC4",
                                textAlign: "right",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {task.dueDate
                                ? format(parseISO(task.dueDate), "dd MMM")
                                : "—"}
                            </div>

                            {/* Chevron */}
                            <button
                              type="button"
                              aria-label={`Open details for ${task.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTaskId(task.id);
                              }}
                              style={{
                                background: "transparent",
                                border: "none",
                                padding: 4,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                color: "#9E9891",
                                borderRadius: 4,
                                flexShrink: 0,
                              }}
                              onMouseEnter={(e) => {
                                (e.currentTarget as HTMLButtonElement).style.color = "#FFFFFF";
                              }}
                              onMouseLeave={(e) => {
                                (e.currentTarget as HTMLButtonElement).style.color = "#9E9891";
                              }}
                            >
                              <ChevronRight size={15} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Empty state when milestone expanded with no tasks */}
                  {isExpanded && stageTasks.length === 0 && (
                    <div
                      id={`milestone-tasks-${stage.id}`}
                      style={{
                        borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                        padding: "12px 16px",
                        fontSize: 12,
                        color: "#9E9891",
                        fontStyle: "italic",
                      }}
                    >
                      No tasks in this milestone.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Task Drawer */}
      {selectedTaskId && (
        <TaskDrawer
          taskId={selectedTaskId}
          onClose={() => setSelectedTaskId(null)}
        />
      )}
    </div>
  );
}
