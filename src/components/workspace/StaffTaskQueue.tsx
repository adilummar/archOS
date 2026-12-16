"use client";

import { taskPriorityLabel } from "@/lib/task-priority";
import { useState } from "react";
import { Play, Pause, CheckSquare, Clock, Calendar, AlertTriangle, Layers, RotateCcw } from "lucide-react";
import type { AssignedTaskItem, ClientRevisionItem, ActiveTaskSession } from "@/hooks/useStaffWorkspace";

interface StaffTaskQueueProps {
  assignedTasks: AssignedTaskItem[];
  clientRevisions: ClientRevisionItem[];
  activeSession: ActiveTaskSession | null;
  onStartTask: (taskId: string) => void;
  isStartingTask?: boolean;
  onPauseTask: (taskId: string) => void;
  isPausingTask?: boolean;
  onSubmitTask: (taskId: string) => void;
  isSubmittingTask?: boolean;
  onStartRevision: (revisionId: string) => void;
  isStartingRevision?: boolean;
  onPauseRevision: (revisionId: string) => void;
  isPausingRevision?: boolean;
}

export function StaffTaskQueue({
  assignedTasks,
  clientRevisions,
  activeSession,
  onStartTask,
  isStartingTask,
  onPauseTask,
  isPausingTask,
  onSubmitTask,
  isSubmittingTask,
  onStartRevision,
  isStartingRevision,
  onPauseRevision,
  isPausingRevision,
}: StaffTaskQueueProps) {
  const [activeTab, setActiveTab] = useState<"tasks" | "revisions">("tasks");

  const getPriorityStyle = (priority: string) => {
    switch (priority?.toLowerCase()) {
      case "urgent":
        return { color: "#FF6B5E", bg: "rgba(255, 107, 94, 0.15)", border: "rgba(255, 107, 94, 0.3)" };
      case "high":
        return { color: "#FFA64D", bg: "rgba(255, 166, 77, 0.15)", border: "rgba(255, 166, 77, 0.3)" };
      case "medium":
        return { color: "#F3DA8E", bg: "rgba(243, 218, 142, 0.15)", border: "rgba(243, 218, 142, 0.3)" };
      default:
        return { color: "#8A8580", bg: "rgba(255, 255, 255, 0.05)", border: "rgba(255, 255, 255, 0.1)" };
    }
  };

  return (
    <div
      style={{
        background: "#141414",
        border: "1px solid rgba(255, 255, 255, 0.06)",
        borderRadius: 14,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Tab Navigation */}
      <div
        style={{
          display: "flex",
          borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
          padding: "0 16px",
          background: "rgba(255, 255, 255, 0.02)",
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab("tasks")}
          style={{
            padding: "14px 16px",
            background: "transparent",
            border: 0,
            borderBottom: `2px solid ${activeTab === "tasks" ? "#6FDC95" : "transparent"}`,
            color: activeTab === "tasks" ? "#FFFFFF" : "#8A8580",
            fontSize: 14,
            fontWeight: 500,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span>Assigned Tasks</span>
          <span
            style={{
              fontSize: 11,
              padding: "2px 7px",
              borderRadius: 10,
              background: activeTab === "tasks" ? "rgba(111, 220, 149, 0.2)" : "rgba(255, 255, 255, 0.08)",
              color: activeTab === "tasks" ? "#6FDC95" : "#8A8580",
            }}
          >
            {assignedTasks.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("revisions")}
          style={{
            padding: "14px 16px",
            background: "transparent",
            border: 0,
            borderBottom: `2px solid ${activeTab === "revisions" ? "#FFA64D" : "transparent"}`,
            color: activeTab === "revisions" ? "#FFFFFF" : "#8A8580",
            fontSize: 14,
            fontWeight: 500,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span>Client Revisions</span>
          <span
            style={{
              fontSize: 11,
              padding: "2px 7px",
              borderRadius: 10,
              background: activeTab === "revisions" ? "rgba(255, 166, 77, 0.2)" : "rgba(255, 255, 255, 0.08)",
              color: activeTab === "revisions" ? "#FFA64D" : "#8A8580",
            }}
          >
            {clientRevisions.length}
          </span>
        </button>
      </div>

      {/* Task List Content */}
      <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: 12 }}>
        {activeTab === "tasks" && (
          <>
            {assignedTasks.length === 0 ? (
              <div style={{ padding: "32px", textAlign: "center", color: "#8A8580", fontSize: 14 }}>
                No active tasks assigned to you. Enjoy your day!
              </div>
            ) : (
              assignedTasks.map((task) => {
                const isActive = activeSession?.taskId === task.id && !activeSession?.clientRevisionId && !activeSession?.isStale;
                // The task that owns a stale/ambiguous open session cannot be (re)started: the server answers 409 until an Admin
                // resolves it or the owner's declaration is approved. Show that instead of an enabled "Resume" button.
                const hasStaleSession = !!activeSession?.isStale && activeSession?.taskId === task.id && !activeSession?.clientRevisionId;
                const pStyle = getPriorityStyle(task.priority);

                return (
                  <div
                    key={task.id}
                    style={{
                      background: isActive ? "rgba(111, 220, 149, 0.05)" : "rgba(255, 255, 255, 0.02)",
                      border: `1px solid ${isActive ? "rgba(111, 220, 149, 0.3)" : "rgba(255, 255, 255, 0.06)"}`,
                      borderRadius: 10,
                      padding: "14px 18px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 16,
                      flexWrap: "wrap",
                      transition: "all 150ms ease",
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 240, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 12, color: "#8A8580" }}>{task.projectName}</span>
                        {task.stageName && (
                          <>
                            <span style={{ color: "#4A4744" }}>•</span>
                            <span style={{ fontSize: 12, color: "#8A8580" }}>{task.stageName}</span>
                          </>
                        )}
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            textTransform: "uppercase",
                            padding: "2px 7px",
                            borderRadius: 6,
                            background: pStyle.bg,
                            border: `1px solid ${pStyle.border}`,
                            color: pStyle.color,
                          }}
                        >
                          {taskPriorityLabel(task.priority)}
                        </span>
                        {task.status === "revision_requested" && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 600,
                              padding: "2px 7px",
                              borderRadius: 6,
                              background: "rgba(255, 166, 77, 0.15)",
                              border: "1px solid rgba(255, 166, 77, 0.3)",
                              color: "#FFA64D",
                            }}
                          >
                            Rework Required
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: 15, fontWeight: 500, color: "#FFFFFF" }}>
                        {task.title}
                      </div>

                      {task.dueDate && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#8A8580" }}>
                          <Calendar size={12} />
                          <span>Due {new Date(task.dueDate).toLocaleDateString()}</span>
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      {isActive ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onPauseTask(task.id)}
                            disabled={isPausingTask}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              padding: "7px 12px",
                              borderRadius: 6,
                              background: "rgba(255, 255, 255, 0.08)",
                              color: "#FFFFFF",
                              border: "1px solid rgba(255, 255, 255, 0.15)",
                              fontSize: 12,
                              fontWeight: 500,
                              cursor: "pointer",
                            }}
                          >
                            <Pause size={12} />
                            Pause
                          </button>
                          <button
                            type="button"
                            onClick={() => onSubmitTask(task.id)}
                            disabled={isSubmittingTask}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              padding: "7px 12px",
                              borderRadius: 6,
                              background: "#6FDC95",
                              color: "#0B0B0B",
                              border: 0,
                              fontSize: 12,
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            <CheckSquare size={12} />
                            Submit
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onStartTask(task.id)}
                          disabled={isStartingTask || hasStaleSession}
                          title={hasStaleSession ? "An earlier session on this task needs review before it can be started again." : undefined}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "8px 14px",
                            borderRadius: 6,
                            background: "rgba(111, 220, 149, 0.12)",
                            color: "#6FDC95",
                            border: "1px solid rgba(111, 220, 149, 0.25)",
                            fontSize: 13,
                            fontWeight: 500,
                            cursor: "pointer",
                            transition: "all 150ms ease",
                          }}
                        >
                          <Play size={13} fill="#6FDC95" />
                          {hasStaleSession
                            ? "Needs review"
                            : task.status === "in_progress"
                            ? "Resume Task"
                            : task.status === "revision_requested"
                            ? "Start Rework"
                            : "Start Task"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {activeTab === "revisions" && (
          <>
            {clientRevisions.length === 0 ? (
              <div style={{ padding: "32px", textAlign: "center", color: "#8A8580", fontSize: 14 }}>
                No active client revisions assigned to you.
              </div>
            ) : (
              clientRevisions.map((rev) => {
                const isActive = activeSession?.clientRevisionId === rev.id && !activeSession?.isStale;

                return (
                  <div
                    key={rev.id}
                    style={{
                      background: isActive ? "rgba(255, 166, 77, 0.05)" : "rgba(255, 255, 255, 0.02)",
                      border: `1px solid ${isActive ? "rgba(255, 166, 77, 0.3)" : "rgba(255, 255, 255, 0.06)"}`,
                      borderRadius: 10,
                      padding: "14px 18px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 16,
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 240, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 12, color: "#8A8580" }}>{rev.projectName}</span>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 600,
                            padding: "2px 7px",
                            borderRadius: 6,
                            background: "rgba(255, 166, 77, 0.15)",
                            border: "1px solid rgba(255, 166, 77, 0.3)",
                            color: "#FFA64D",
                          }}
                        >
                          Client Revision #{rev.revisionNumber}
                        </span>
                      </div>

                      <div style={{ fontSize: 15, fontWeight: 500, color: "#FFFFFF" }}>
                        {rev.taskTitle}
                      </div>

                      <div style={{ fontSize: 13, color: "#CFCAC4" }}>
                        {rev.requestDescription}
                      </div>

                      {rev.dueDate && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#8A8580" }}>
                          <Calendar size={12} />
                          <span>Due {new Date(rev.dueDate).toLocaleDateString()}</span>
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div>
                      {isActive ? (
                        <button
                          type="button"
                          onClick={() => onPauseRevision(rev.id)}
                          disabled={isPausingRevision}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "7px 12px",
                            borderRadius: 6,
                            background: "rgba(255, 255, 255, 0.08)",
                            color: "#FFFFFF",
                            border: "1px solid rgba(255, 255, 255, 0.15)",
                            fontSize: 12,
                            fontWeight: 500,
                            cursor: "pointer",
                          }}
                        >
                          <Pause size={12} />
                          Pause
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onStartRevision(rev.id)}
                          disabled={isStartingRevision}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "8px 14px",
                            borderRadius: 6,
                            background: "rgba(255, 166, 77, 0.12)",
                            color: "#FFA64D",
                            border: "1px solid rgba(255, 166, 77, 0.25)",
                            fontSize: 13,
                            fontWeight: 500,
                            cursor: "pointer",
                          }}
                        >
                          <Play size={13} fill="#FFA64D" />
                          Start Revision
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </div>
  );
}
