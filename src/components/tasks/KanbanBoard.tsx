"use client";
/**
 * Kanban board for the Tasks page. Extracted from tasks/page.tsx (perf audit F-08) so that @dnd-kit and
 * the card/column components are code-split and only downloaded when the Kanban view is opened.
 */

import { normalizeTaskPriority } from "@/lib/task-priority";
import { memo, useCallback, useState } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { GripVertical } from "lucide-react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Avatar } from "@/components/shared/Avatar";
import { TaskActionIndicator, RevisionChip, ClientRevisionTaskBadge } from "@/components/tasks/TaskActionIndicator";
import { isTaskCompleted } from "@/lib/task-utils";
import type { Task, TaskStatus, Priority } from "@/lib/store/types";

const PRIORITY_DOT: Record<Priority, string> = {
  low: "#8A8580",
  normal: "#FFA64D",
  high: "#FF6B5E",
};

const KANBAN_COLUMNS: { id: TaskStatus; label: string; color: string }[] = [
  { id: "todo", label: "Not Started", color: "#8A8580" },
  { id: "in_progress", label: "In Progress", color: "#6FA8FF" },
  { id: "submitted_for_review", label: "In Review", color: "#FFA64D" },
  { id: "revision_requested", label: "Rework Required", color: "#D9A15B" },
  { id: "approved", label: "Approved", color: "#6FDC95" },
  { id: "done", label: "Done", color: "#6FDC95" },
  { id: "blocked", label: "Blocked", color: "#FF6B5E" },
];

// ─── Sortable Kanban Card ─────────────────────────────────────────────────────

type SortableKanbanCardProps = {
  task: Task;
  assignee?: { name: string; avatarColor: string; avatarInitials: string };
  project?: { id: string; name: string };
  /** When set, the project name links to /{firmSlug}/projects/{id}?tab=tasks. */
  firmSlug?: string;
  onSelect: (id: string) => void;
};

// Memoised (perf audit B): a single optimistic status change re-renders only the affected cards,
// not every card on the board. The assignee/project props are rebuilt each parent render, so compare by value.
const sortableKanbanCardPropsEqual = (a: SortableKanbanCardProps, b: SortableKanbanCardProps) =>
  a.task === b.task &&
  a.onSelect === b.onSelect &&
  a.assignee?.name === b.assignee?.name &&
  a.assignee?.avatarColor === b.assignee?.avatarColor &&
  a.assignee?.avatarInitials === b.assignee?.avatarInitials &&
  a.project?.id === b.project?.id &&
  a.project?.name === b.project?.name &&
  a.firmSlug === b.firmSlug;

const SortableKanbanCard = memo(function SortableKanbanCard({
  task,
  assignee,
  project,
  firmSlug,
  onSelect,
}: SortableKanbanCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: task.id });

  const isOverdue =
    task.dueDate &&
    new Date(task.dueDate) < new Date() &&
    !isTaskCompleted(task.status) &&
    task.status !== "cancelled";

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      onClick={() => onSelect(task.id)}
      className="t cursor-pointer flex flex-col gap-2 transition-all duration-150"
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        borderRadius: 8,
        padding: "12px 14px",
        opacity: isDragging ? 0.85 : 1,
        border: `1px solid ${isOverdue ? "#FF6B5E" : isDragging ? "#6FDC95" : "rgba(255, 255, 255, 0.08)"}`,
        boxShadow: isDragging ? "0 10px 25px rgba(0,0,0,0.5)" : "none",
        position: "relative",
      }}
    >
      {/* Drag handle + priority bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div
          {...listeners}
          title="Drag to reorder"
          onClick={(e) => e.stopPropagation()}
          style={{
            display: "flex",
            alignItems: "center",
            color: "#8A8580",
            cursor: "grab",
            touchAction: "none",
            flexShrink: 0,
          }}
        >
          <GripVertical size={13} strokeWidth={1.5} />
        </div>
        <div
          style={{
            flex: 1,
            height: 2,
            background: PRIORITY_DOT[normalizeTaskPriority(task.priority)] ?? "transparent",
            borderRadius: 1,
            opacity: 0.8,
          }}
        />
      </div>

      <p style={{ margin: 0, fontSize: 13, color: "#F3F1EE", lineHeight: 1.4, fontWeight: 500 }}>
        {task.title}
      </p>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <TaskActionIndicator status={task.status} compact />
        <RevisionChip count={task.revisionCount} />
        <ClientRevisionTaskBadge taskId={task.id} status={task.status} compact />
      </div>

      {project && (
        <span style={{
          fontSize: 11,
          color: "#CFCAC4",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}>
          {firmSlug ? (
            <Link
              href={`/${firmSlug}/projects/${project.id}?tab=tasks`}
              // Card click opens the drawer; the dnd listeners are only on the grip handle, so the link is safe to click.
              onClick={(e) => e.stopPropagation()}
              title={`Open ${project.name} tasks`}
              className="hover:underline"
              style={{ color: "#9FE8B5", textDecoration: "none" }}
            >
              {project.name}
            </Link>
          ) : (
            project.name
          )}
        </span>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
        {assignee ? (
          <Avatar name={assignee.name} color={assignee.avatarColor} initials={assignee.avatarInitials} size="sm" />
        ) : <span />}
        {task.dueDate && (
          <span style={{
            fontSize: 11,
            fontFamily: "var(--font-mono)",
            fontVariantNumeric: "tabular-nums",
            color: isOverdue ? "#FF9A8F" : "#8A8580",
            fontWeight: isOverdue ? 500 : 400,
          }}>
            {(task.dueDate ? format(parseISO(task.dueDate), "d MMM") : "")}
          </span>
        )}
      </div>
    </div>
  );
}, sortableKanbanCardPropsEqual);

// ─── Kanban Column ────────────────────────────────────────────────────────────

/**
 * Cards rendered per column before "Show more" (perf audit B2.3). With thousands of tasks, rendering every card
 * took ~11 s; the header count still shows the true total. Column semantics (which cards belong where, drag
 * between columns) are unchanged - only how many cards are mounted at once.
 */
export const KANBAN_PAGE_SIZE = 40;

type KanbanColumnProps = {
  col: typeof KANBAN_COLUMNS[0];
  tasks: Task[];
  users: import("@/lib/store/types").User[];
  projects: import("@/lib/store/types").Project[];
  firmSlug?: string;
  onTaskClick: (id: string) => void;
  /** How many cards of this column are currently mounted. */
  visibleCount: number;
  onShowMore: (columnId: TaskStatus) => void;
};

// `tasks` is a freshly filtered array on every page render, so compare it element-wise.
const kanbanColumnPropsEqual = (a: KanbanColumnProps, b: KanbanColumnProps) =>
  a.col === b.col &&
  a.users === b.users &&
  a.projects === b.projects &&
  a.firmSlug === b.firmSlug &&
  a.onTaskClick === b.onTaskClick &&
  a.visibleCount === b.visibleCount &&
  a.onShowMore === b.onShowMore &&
  a.tasks.length === b.tasks.length &&
  a.tasks.every((t, i) => t === b.tasks[i]);

const KanbanColumn = memo(function KanbanColumn({
  col,
  tasks,
  users,
  projects,
  firmSlug,
  onTaskClick,
  visibleCount,
  onShowMore,
}: KanbanColumnProps) {
  const shown = tasks.length > visibleCount ? tasks.slice(0, visibleCount) : tasks;
  const remaining = tasks.length - shown.length;
  return (
    <div
      style={{
        width: 260,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        background: "#111111",
        borderRadius: 10,
        border: "1px solid #2B2B2B",
        padding: "12px",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          paddingBottom: 10,
          borderBottom: `2px solid ${col.color}`,
          marginBottom: 12,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 500, color: "#FFFFFF" }}>{col.label}</span>
        <span
          style={{
            fontSize: 11,
            fontWeight: 500,
            color: "#CFCAC4",
            background: "rgba(255, 255, 255, 0.08)",
            padding: "2px 8px",
            borderRadius: 99,
            fontFamily: "var(--font-mono)",
          }}
        >
          {tasks.length}
        </span>
      </div>

      <SortableContext items={shown.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 60 }}>
          {shown.map((task) => {
            const assignee = users.find((u) => u.id === task.assigneeId);
            const project = projects.find((p) => p.id === task.projectId);
            return (
              <SortableKanbanCard
                key={task.id}
                task={task}
                assignee={assignee ? { name: assignee.name, avatarColor: assignee.avatarColor, avatarInitials: assignee.avatarInitials } : undefined}
                project={project ? { id: project.id, name: project.name } : undefined}
                firmSlug={firmSlug}
                onSelect={onTaskClick}
              />
            );
          })}
          {remaining > 0 && (
            <button
              type="button"
              onClick={() => onShowMore(col.id)}
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px dashed rgba(255, 255, 255, 0.18)",
                background: "transparent",
                color: "#CFCAC4",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Show {Math.min(KANBAN_PAGE_SIZE, remaining)} more ({remaining} remaining)
            </button>
          )}
          {tasks.length === 0 && (
            <div
              style={{
                padding: "24px 12px",
                textAlign: "center",
                fontSize: 12,
                color: "#8A8580",
                border: "1px dashed rgba(255, 255, 255, 0.1)",
                borderRadius: 8,
              }}
            >
              No tasks
            </div>
          )}
        </div>
      </SortableContext>
    </div>
  );
}, kanbanColumnPropsEqual);


export interface KanbanBoardProps {
  tasks: Task[];
  users: import("@/lib/store/types").User[];
  projects: import("@/lib/store/types").Project[];
  /** Firm slug for project-name links (project Task tab). */
  firmSlug?: string;
  onTaskClick: (id: string) => void;
  /** Called when a card is dropped on a different column / on a card of a different status. */
  onMove: (taskId: string, status: TaskStatus, label: string) => void;
}

export function KanbanBoard({ tasks, users, projects, firmSlug, onTaskClick, onMove }: KanbanBoardProps) {
  const [visibleByColumn, setVisibleByColumn] = useState<Record<string, number>>({});
  const showMore = useCallback(
    (columnId: TaskStatus) => setVisibleByColumn((v) => ({ ...v, [columnId]: (v[columnId] ?? KANBAN_PAGE_SIZE) + KANBAN_PAGE_SIZE })),
    []
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const targetColumn = KANBAN_COLUMNS.find((c) => c.id === over.id);
    const sourceTask = tasks.find((t) => t.id === active.id);
    if (!sourceTask) return;

    if (targetColumn && sourceTask.status !== targetColumn.id) {
      onMove(sourceTask.id, targetColumn.id, targetColumn.label);
    } else {
      const overTask = tasks.find((t) => t.id === over.id);
      if (overTask && sourceTask.status !== overTask.status) {
        const col = KANBAN_COLUMNS.find((c) => c.id === overTask.status);
        onMove(sourceTask.id, overTask.status, col?.label ?? overTask.status);
      }
    }
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <div style={{ display: "flex", gap: 14, overflowX: "auto", paddingBottom: 16 }}>
        {KANBAN_COLUMNS.map((col) => {
          const colTasks = tasks.filter((t) => {
            if (col.id === "todo") return ["todo", "active", "assigned", "future"].includes(t.status);
            if (col.id === "submitted_for_review") return ["review", "submitted_for_review"].includes(t.status);
            if (col.id === "done") return t.status === "done" || t.status === "completed";
            return t.status === col.id;
          });
          return (
            <KanbanColumn
              key={col.id}
              col={col}
              tasks={colTasks}
              users={users}
              projects={projects}
              firmSlug={firmSlug}
              onTaskClick={onTaskClick}
              visibleCount={visibleByColumn[col.id] ?? KANBAN_PAGE_SIZE}
              onShowMore={showMore}
            />
          );
        })}
      </div>
    </DndContext>
  );
}
