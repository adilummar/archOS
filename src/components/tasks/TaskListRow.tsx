"use client";
/**
 * One row of the Tasks list view. Extracted verbatim from tasks/page.tsx (perf audit B2.1) and wrapped in
 * React.memo so that typing in the search box, toggling filters or opening a drawer re-renders only the rows
 * whose props actually changed, instead of every row on the page. All props are primitives, stable objects
 * (task / project come from cached lists) or stable state setters.
 */

import { normalizeTaskPriority, taskPriorityLabel } from "@/lib/task-priority";
import { memo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { format, parseISO } from "date-fns";
import { TaskActionMenu } from "@/components/tasks/TaskActionMenu";
import { AssignTaskDialog } from "@/components/tasks/AssignTaskDialog";
import { getDateInTimezone } from "@/lib/timezone";
import { getSubtaskProgress, isTaskInProgress, getTaskActionState } from "@/lib/task-utils";
import { RevisionChip, ClientRevisionTaskBadge } from "@/components/tasks/TaskActionIndicator";
import { formatWorkSeconds } from "@/hooks/useProjects";
import type { Task, Project } from "@/lib/store/types";

export const TASK_ROW_GRID = "1fr 180px 140px 100px 130px 150px 36px";

export interface TaskListRowProps {
  task: Task;
  /** The task's project resolved from the full projects list (or the embedded fallback). */
  project: Project | undefined;
  firmTimezone: string;
  todayLocalStr: string;
  onOpen: (taskId: string) => void;
  onCancel: (task: Task) => void;
  onDelete: (task: Task) => void;
  onArchive: (task: Task) => void;
  /** Tracked work time on this task in seconds (Admin / Team Lead only). Omitted = not shown. */
  workSeconds?: number;
}

function TaskListRowImpl({ task, project, firmTimezone, todayLocalStr, onOpen, onCancel, onDelete, onArchive, workSeconds }: TaskListRowProps) {
  const [assignOpen, setAssignOpen] = useState(false);
  const firmSlug = useParams<{ firmSlug: string }>()?.firmSlug;
  const isDone = ["done", "completed", "approved"].includes(task.status);
  // A task in review waits on the reviewer: it is labelled In Review, never Overdue / Due Today (owner 2026-12-13).
  const inReview = task.status === "submitted_for_review" || task.status === "review";
  const taskDueDateStr = task.dueDate ? getDateInTimezone(task.dueDate, firmTimezone) : "";
  const isOverdue = !isDone && !inReview && Boolean(taskDueDateStr && taskDueDateStr < todayLocalStr);
  const isDueToday = !isDone && !inReview && Boolean(taskDueDateStr && taskDueDateStr === todayLocalStr);

  const projectName = project?.name || "General Project";

  const priorityColor =
    normalizeTaskPriority(task.priority) === "high"
      ? "#FF9A8F"
      : normalizeTaskPriority(task.priority) === "normal"
      ? "#FFC38A"
      : "#8C877D";

  const isCancelled = task.status === "cancelled";
  const statusColor =
    isCancelled
      ? "#FF9A8F"
      : isDone
      ? "#9FE8B5"
      : isOverdue
      ? "#FF9A8F"
      : isDueToday
      ? "#FFA64D"
      : isTaskInProgress(task.status)
      ? "#7DD3FC"
      : task.status === "submitted_for_review" || task.status === "review"
      ? "#FFA64D"
      : task.status === "revision_requested"
      ? "#D9A15B"
      : task.status === "blocked"
      ? "#FF9A8F"
      : "#8C877D";

  const statusLabel =
    isCancelled
      ? "Cancelled"
      : isDone
      ? "Done"
      : isOverdue
      ? "Overdue"
      : isDueToday
      ? "Due Today"
      : isTaskInProgress(task.status)
      ? "In progress"
      : task.status === "submitted_for_review" || task.status === "review"
      ? "In Review"
      : task.status === "revision_requested"
      ? "Rework Required"
      : task.status === "blocked"
      ? "Blocked"
      : "Not Started";

  const actionState = getTaskActionState(task.status);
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
      onClick={() => onOpen(task.id)}
      className="staff-grid hover:bg-white/[0.03] m-task"
      style={{
        gridTemplateColumns: TASK_ROW_GRID,
        padding: "12px 20px",
        borderTop: "1px solid #2B2B2B",
        alignItems: "center",
        cursor: "pointer",
        transition: "background 0.15s ease",
        minWidth: 800,
      }}
    >
      <div>
        <div
          style={{
            fontWeight: 500,
            color: isDone ? "#8C877D" : isCancelled ? "#7a7a7a" : "#F5F2EB",
            textDecoration: isDone || isCancelled ? "line-through" : "none",
            fontSize: 13,
          }}
        >
          {/* A real button carries keyboard focus and opens the drawer; the row's own click stays for the mouse (TASK-04). */}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpen(task.id); }}
            style={{ all: "unset", cursor: "pointer", font: "inherit", color: "inherit", textDecoration: "inherit" }}
            className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {task.title}
          </button>
          {workSeconds ? (
            <span title="Tracked work time on this task" style={{ marginLeft: 8, fontSize: 11, color: "#6FDC95" }}>
              <span className="sr-only">, tracked time </span>
              {formatWorkSeconds(workSeconds)}
            </span>
          ) : null}
          {task.revisionCount ? (
            <span style={{ marginLeft: 8, verticalAlign: "middle" }}>
              <RevisionChip count={task.revisionCount} />
            </span>
          ) : null}
          <span style={{ marginLeft: 8, verticalAlign: "middle" }}>
            <ClientRevisionTaskBadge taskId={task.id} status={task.status} compact />
          </span>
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
      <div style={{ fontSize: 12, color: "#8C877D", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {firmSlug && task.projectId ? (
          <Link
            href={`/${firmSlug}/projects/${task.projectId}?tab=tasks`}
            onClick={(e) => e.stopPropagation()}
            title={`Open ${projectName} tasks`}
            className="hover:underline"
            style={{ color: "#9FE8B5", textDecoration: "none" }}
          >
            {projectName}
          </Link>
        ) : (
          projectName
        )}
      </div>
      <div className="staff-mono" style={{ fontSize: 12 }}>
        {task.dueDate ? (
          <span
            style={{
              color: isOverdue ? "#FF9A8F" : isDueToday ? "#FFA64D" : "#CFCAC4",
              fontWeight: isOverdue || isDueToday ? 500 : 400,
            }}
          >
            {isDueToday ? `Today · ${format(parseISO(task.dueDate), "MMM d")}` : format(parseISO(task.dueDate), "MMM d")}
          </span>
        ) : (
          <span style={{ color: "#66615C" }}>No due date</span>
        )}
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
        {!isDone && !isCancelled && actionState.owner !== "none" && (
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
      <div style={{ display: "flex", justifyContent: "flex-end" }} onClick={(e) => e.stopPropagation()}>
        <TaskActionMenu
          task={task}
          project={project}
          onEdit={() => onOpen(task.id)}
          onAssign={() => setAssignOpen(true)}
          onCancelTask={() => onCancel(task)}
          onDeleteTask={() => onDelete(task)}
          onArchiveTask={() => onArchive(task)}
        />
        <AssignTaskDialog task={task} project={project} open={assignOpen} onClose={() => setAssignOpen(false)} />
      </div>
    </div>
  );
}

export const TaskListRow = memo(TaskListRowImpl);
