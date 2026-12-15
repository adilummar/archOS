"use client";

import React, { useState, useEffect } from "react";
import {
  Plus,
  ArrowUp,
  ArrowDown,
  Trash2,
  Bookmark,
  Check,
  X,
  ChevronDown,
  ChevronRight,
  ListTodo,
  GripVertical,
  Loader2,
} from "lucide-react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragStartEvent,
  DragOverlay,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useScopeEditor } from "@/hooks/useScopeEditor";
import { toast } from "@/lib/store/toast.store";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { SaveAsTemplateModal } from "./SaveAsTemplateModal";
import type { ProjectStage, Task } from "@/lib/store/types";

interface ScopeOfWorkEditorProps {
  projectId: string;
  firmId: string;
  projectName: string;
  stages: ProjectStage[];
  tasks: Task[];
  canEdit: boolean;
  onClose: () => void;
}

// ─── Sortable Task Row ─────────────────────────────────────────────────────────

interface SortableTaskRowProps {
  task: Task;
  taskIdx: number;
  stageIdx: number;
  stageId: string;
  isFirstTask: boolean;
  isLastTask: boolean;
  canEdit: boolean;
  isSavingOrder: boolean;
  editingTaskId: string | null;
  editingTaskTitle: string;
  setEditingTaskId: (id: string | null) => void;
  setEditingTaskTitle: (title: string) => void;
  handleRenameTask: (task: Task) => void;
  handleMoveTask: (stageId: string, index: number, direction: "up" | "down") => void;
  promptDeleteTask: (task: Task) => void;
  expandedTaskIds: Record<string, boolean>;
  setExpandedTaskIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  addingSubtaskTaskId: string | null;
  setAddingSubtaskTaskId: (id: string | null) => void;
  newSubtaskTitle: string;
  setNewSubtaskTitle: (title: string) => void;
  handleAddSubtask: (taskId: string) => void;
  deleteTaskPending: boolean;
}

function SortableTaskRow({
  task,
  taskIdx,
  stageIdx,
  stageId,
  isFirstTask,
  isLastTask,
  canEdit,
  isSavingOrder,
  editingTaskId,
  editingTaskTitle,
  setEditingTaskId,
  setEditingTaskTitle,
  handleRenameTask,
  handleMoveTask,
  promptDeleteTask,
  expandedTaskIds,
  setExpandedTaskIds,
  addingSubtaskTaskId,
  setAddingSubtaskTaskId,
  newSubtaskTitle,
  setNewSubtaskTitle,
  handleAddSubtask,
  deleteTaskPending,
}: SortableTaskRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `task-${task.id}`,
    disabled: !canEdit,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
    backgroundColor: isDragging ? "rgba(47, 117, 86, 0.08)" : "rgba(0, 0, 0, 0.35)",
    border: isDragging ? "1px dashed #6FDC95" : "1px solid rgba(255, 255, 255, 0.04)",
    borderRadius: 8,
    padding: "8px 12px",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    position: "relative",
    zIndex: isDragging ? 25 : 1,
  };

  const subtasks = task.subtasks || [];
  const isExpanded = !!expandedTaskIds[task.id];

  return (
    <div ref={setNodeRef} style={style}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
          {/* Six-dot Drag Handle for Task */}
          {canEdit && (
            <div
              {...attributes}
              {...listeners}
              role="button"
              aria-label={`Drag to reorder task ${task.title}`}
              title="Drag to reorder task"
              tabIndex={0}
              style={{
                cursor: "grab",
                color: "#736F6A",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "2px",
                borderRadius: "4px",
                touchAction: "none",
                transition: "color 0.15s ease",
                flexShrink: 0,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#6FDC95")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "#736F6A")}
            >
              <GripVertical size={14} />
            </div>
          )}

          <span style={{ fontSize: 11, color: "#9E9891", flexShrink: 0, minWidth: 26 }}>
            {stageIdx + 1}.{taskIdx + 1}
          </span>

          {editingTaskId === task.id ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flex: 1,
              }}
            >
              <input
                type="text"
                value={editingTaskTitle}
                onChange={(e) => setEditingTaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRenameTask(task);
                  if (e.key === "Escape") setEditingTaskId(null);
                }}
                autoFocus
                style={{
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid #6FDC95",
                  borderRadius: 6,
                  color: "#FFFFFF",
                  fontSize: 13,
                  padding: "3px 6px",
                  outline: "none",
                  width: "100%",
                  maxWidth: 280,
                  fontFamily: "var(--font-sans)",
                }}
              />
              <button
                type="button"
                onClick={() => handleRenameTask(task)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#6FDC95",
                  cursor: "pointer",
                  padding: 2,
                }}
              >
                <Check size={13} />
              </button>
              <button
                type="button"
                onClick={() => setEditingTaskId(null)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#9E9891",
                  cursor: "pointer",
                  padding: 2,
                }}
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <span
              onClick={() => {
                if (canEdit) {
                  setEditingTaskId(task.id);
                  setEditingTaskTitle(task.title);
                }
              }}
              style={{
                fontSize: 13,
                color: "#F3F1EE",
                cursor: canEdit ? "pointer" : "default",
                wordBreak: "break-word",
              }}
              title={canEdit ? "Click to rename task" : undefined}
            >
              {task.title}
            </span>
          )}
        </div>

        {/* Task Controls: Subtasks, Move Up/Down, Delete */}
        {canEdit && (
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            {subtasks.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedTaskIds((prev) => ({
                    ...prev,
                    [task.id]: !isExpanded,
                  }))
                }
                style={{
                  background: "rgba(255, 255, 255, 0.08)",
                  border: "none",
                  borderRadius: 4,
                  color: "#CFCAC4",
                  fontSize: 11,
                  padding: "2px 6px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <ListTodo size={11} />
                <span>{subtasks.length}</span>
                {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              </button>
            )}

            <button
              type="button"
              onClick={() => handleMoveTask(stageId, taskIdx, "up")}
              disabled={isFirstTask || isSavingOrder}
              title="Move Task Up"
              style={{
                background: "transparent",
                border: "none",
                color: isFirstTask ? "rgba(255, 255, 255, 0.15)" : "#BDB8B2",
                cursor: isFirstTask || isSavingOrder ? "not-allowed" : "pointer",
                padding: 2,
              }}
            >
              <ArrowUp size={12} />
            </button>

            <button
              type="button"
              onClick={() => handleMoveTask(stageId, taskIdx, "down")}
              disabled={isLastTask || isSavingOrder}
              title="Move Task Down"
              style={{
                background: "transparent",
                border: "none",
                color: isLastTask ? "rgba(255, 255, 255, 0.15)" : "#BDB8B2",
                cursor: isLastTask || isSavingOrder ? "not-allowed" : "pointer",
                padding: 2,
              }}
            >
              <ArrowDown size={12} />
            </button>

            <button
              type="button"
              onClick={() => promptDeleteTask(task)}
              disabled={deleteTaskPending}
              title="Delete or Archive Task"
              style={{
                background: "transparent",
                border: "none",
                color: "#FF6B5E",
                cursor: deleteTaskPending ? "not-allowed" : "pointer",
                padding: 2,
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      {/* Subtasks List */}
      {isExpanded && subtasks.length > 0 && (
        <div
          style={{
            paddingLeft: 20,
            paddingTop: 4,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {subtasks.map((st: any, sIdx: number) => (
            <div
              key={st.id || sIdx}
              style={{
                fontSize: 12,
                color: "#CFCAC4",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <div
                style={{
                  width: 4,
                  height: 4,
                  borderRadius: "50%",
                  backgroundColor: "rgba(255, 255, 255, 0.25)",
                }}
              />
              <span>{st.title}</span>
            </div>
          ))}
        </div>
      )}

      {/* Add Subtask Form / Button */}
      {canEdit && addingSubtaskTaskId === task.id ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            marginTop: 4,
            paddingLeft: 20,
          }}
        >
          <input
            type="text"
            placeholder="Subtask title..."
            value={newSubtaskTitle}
            onChange={(e) => setNewSubtaskTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddSubtask(task.id);
              if (e.key === "Escape") setAddingSubtaskTaskId(null);
            }}
            autoFocus
            style={{
              backgroundColor: "rgba(0, 0, 0, 0.35)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              borderRadius: 4,
              padding: "3px 6px",
              fontSize: 12,
              color: "#FFFFFF",
              outline: "none",
              flex: 1,
              maxWidth: 240,
              fontFamily: "var(--font-sans)",
            }}
          />
          <button
            type="button"
            onClick={() => handleAddSubtask(task.id)}
            style={{
              background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
              border: "none",
              borderRadius: 99,
              color: "#fff",
              padding: "3px 10px",
              fontSize: 11,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => setAddingSubtaskTaskId(null)}
            style={{
              backgroundColor: "transparent",
              border: "none",
              color: "#9E9891",
              cursor: "pointer",
              padding: "3px 6px",
              fontSize: 11,
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        canEdit && (
          <div style={{ paddingLeft: 20 }}>
            <button
              type="button"
              onClick={() => {
                setAddingSubtaskTaskId(task.id);
                setNewSubtaskTitle("");
              }}
              style={{
                backgroundColor: "transparent",
                border: "none",
                color: "#9E9891",
                fontSize: 11,
                cursor: "pointer",
                padding: 0,
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Plus size={10} />
              <span>Add subtask</span>
            </button>
          </div>
        )
      )}
    </div>
  );
}

// ─── Sortable Stage Row ────────────────────────────────────────────────────────

interface SortableStageRowProps {
  stage: ProjectStage;
  stageIdx: number;
  stageTasks: Task[];
  isFirstStage: boolean;
  isLastStage: boolean;
  canEdit: boolean;
  isSavingOrder: boolean;
  editingStageId: string | null;
  editingStageName: string;
  setEditingStageId: (id: string | null) => void;
  setEditingStageName: (name: string) => void;
  handleRenameStage: (stage: ProjectStage) => void;
  handleMoveStage: (index: number, direction: "up" | "down") => void;
  promptDeleteStage: (stage: ProjectStage) => void;
  deleteStagePending: boolean;
  children: React.ReactNode;
}

function SortableStageRow({
  stage,
  stageIdx,
  stageTasks,
  isFirstStage,
  isLastStage,
  canEdit,
  isSavingOrder,
  editingStageId,
  editingStageName,
  setEditingStageId,
  setEditingStageName,
  handleRenameStage,
  handleMoveStage,
  promptDeleteStage,
  deleteStagePending,
  children,
}: SortableStageRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `stage-${stage.id}`,
    disabled: !canEdit,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
    backgroundColor: isDragging ? "rgba(47, 117, 86, 0.08)" : "rgba(0, 0, 0, 0.22)",
    border: isDragging ? "1px dashed #6FDC95" : "1px solid rgba(255, 255, 255, 0.06)",
    borderRadius: 10,
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    position: "relative",
    zIndex: isDragging ? 20 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      {/* Stage Header Strip */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flex: 1,
          }}
        >
          {/* Six-dot Drag Handle for Stage */}
          {canEdit && (
            <div
              {...attributes}
              {...listeners}
              role="button"
              aria-label={`Drag to reorder stage ${stage.name}`}
              title="Drag to reorder stage"
              tabIndex={0}
              style={{
                cursor: "grab",
                color: "#8C8C8C",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "4px 2px",
                borderRadius: "4px",
                touchAction: "none",
                transition: "color 0.15s ease",
                flexShrink: 0,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = "#6FDC95")}
              onMouseLeave={(e) => (e.currentTarget.style.color = "#8C8C8C")}
            >
              <GripVertical size={16} />
            </div>
          )}

          <span
            style={{
              fontSize: 11,
              fontWeight: 500,
              backgroundColor: "rgba(255, 255, 255, 0.08)",
              color: "#CFCAC4",
              padding: "2px 8px",
              borderRadius: 6,
              border: "1px solid rgba(255, 255, 255, 0.08)",
              flexShrink: 0,
            }}
          >
            STAGE {stageIdx + 1}
          </span>

          {editingStageId === stage.id ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
              <input
                type="text"
                value={editingStageName}
                onChange={(e) => setEditingStageName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleRenameStage(stage);
                  if (e.key === "Escape") setEditingStageId(null);
                }}
                autoFocus
                style={{
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid #6FDC95",
                  borderRadius: 6,
                  color: "#FFFFFF",
                  fontSize: 13,
                  padding: "4px 8px",
                  outline: "none",
                  width: "100%",
                  maxWidth: 320,
                  fontFamily: "var(--font-sans)",
                }}
              />
              <button
                type="button"
                onClick={() => handleRenameStage(stage)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#6FDC95",
                  cursor: "pointer",
                  padding: 4,
                }}
              >
                <Check size={14} />
              </button>
              <button
                type="button"
                onClick={() => setEditingStageId(null)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#9E9891",
                  cursor: "pointer",
                  padding: 4,
                }}
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <div
              onClick={() => {
                if (canEdit) {
                  setEditingStageId(stage.id);
                  setEditingStageName(stage.name);
                }
              }}
              style={{
                fontSize: 14,
                fontWeight: 500,
                color: "#FFFFFF",
                cursor: canEdit ? "pointer" : "default",
                wordBreak: "break-word",
              }}
              title={canEdit ? "Click to rename stage" : undefined}
            >
              {stage.name}
            </div>
          )}
        </div>

        {/* Stage Order Controls & Delete */}
        {canEdit && (
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => handleMoveStage(stageIdx, "up")}
              disabled={isFirstStage || isSavingOrder}
              title="Move Stage Up"
              style={{
                background: "transparent",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: 6,
                color: isFirstStage ? "rgba(255, 255, 255, 0.15)" : "#BDB8B2",
                padding: "4px 6px",
                cursor: isFirstStage || isSavingOrder ? "not-allowed" : "pointer",
              }}
            >
              <ArrowUp size={12} />
            </button>

            <button
              type="button"
              onClick={() => handleMoveStage(stageIdx, "down")}
              disabled={isLastStage || isSavingOrder}
              title="Move Stage Down"
              style={{
                background: "transparent",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: 6,
                color: isLastStage ? "rgba(255, 255, 255, 0.15)" : "#BDB8B2",
                padding: "4px 6px",
                cursor: isLastStage || isSavingOrder ? "not-allowed" : "pointer",
              }}
            >
              <ArrowDown size={12} />
            </button>

            <button
              type="button"
              onClick={() => promptDeleteStage(stage)}
              disabled={deleteStagePending}
              title="Delete or Archive Stage"
              style={{
                background: "transparent",
                border: "1px solid rgba(255, 107, 94, 0.2)",
                borderRadius: 6,
                color: "#FF6B5E",
                padding: "4px 6px",
                cursor: deleteStagePending ? "not-allowed" : "pointer",
                marginLeft: 4,
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      {/* Tasks in this Stage */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          paddingLeft: 12,
          borderLeft: "2px solid rgba(255, 255, 255, 0.08)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

// ─── Main Scope of Work Editor ────────────────────────────────────────────────

export function ScopeOfWorkEditor({
  projectId,
  firmId,
  projectName,
  stages,
  tasks,
  canEdit,
  onClose,
}: ScopeOfWorkEditorProps) {
  const {
    createStage,
    updateStage,
    reorderStages,
    deleteStage,
    reorderTasks,
    createTask,
    updateTask,
    deleteTask,
    addSubtask,
  } = useScopeEditor(projectId, firmId);

  // Local state for instant optimistic updates and smooth drag animations
  const [localStages, setLocalStages] = useState<ProjectStage[]>(() =>
    [...stages].filter((s) => !s.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  );

  const [localTasks, setLocalTasks] = useState<Task[]>(() =>
    [...tasks].filter((t) => !t.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  );

  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  // Synchronize when external props update (e.g. after refetch)
  useEffect(() => {
    setLocalStages([...stages].filter((s) => !s.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
  }, [stages]);

  useEffect(() => {
    setLocalTasks([...tasks].filter((t) => !t.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
  }, [tasks]);

  // Modal states
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [confirmDialogState, setConfirmDialogState] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    isDestructive: boolean;
    confirmLabel: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: "",
    description: "",
    isDestructive: false,
    confirmLabel: "Confirm",
    onConfirm: () => {},
  });

  // New stage form state
  const [isAddingStage, setIsAddingStage] = useState(false);
  const [newStageName, setNewStageName] = useState("");

  // New task form state per stage
  const [addingTaskStageId, setAddingTaskStageId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");

  // New subtask form state per task
  const [addingSubtaskTaskId, setAddingSubtaskTaskId] = useState<string | null>(null);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");

  // Expanded subtasks state
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({});

  // Editing names inline
  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [editingStageName, setEditingStageName] = useState("");
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskTitle, setEditingTaskTitle] = useState("");

  // DnD Sensors: 5px distance constraint ensures standard clicks and inputs are never hijacked
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const getStageTasks = (stageId: string) => {
    return localTasks
      .filter((t) => t.stageId === stageId && !t.isArchived)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  };

  // Find dragged stage / task for DragOverlay preview
  const activeStage = activeId?.startsWith("stage-")
    ? localStages.find((s) => `stage-${s.id}` === activeId)
    : null;

  const activeTask = activeId?.startsWith("task-")
    ? localTasks.find((t) => `task-${t.id}` === activeId)
    : null;

  // ── Drag & Drop Handlers ───────────────────────────────────────────────────

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragCancel = () => {
    setActiveId(null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (!over || active.id === over.id) return;

    const activeIdStr = String(active.id);
    const overIdStr = String(over.id);

    // 1. Stage Reordering
    if (activeIdStr.startsWith("stage-") && overIdStr.startsWith("stage-")) {
      const activeStageId = activeIdStr.replace("stage-", "");
      const overStageId = overIdStr.replace("stage-", "");
      const oldIndex = localStages.findIndex((s) => s.id === activeStageId);
      const newIndex = localStages.findIndex((s) => s.id === overStageId);
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

      const newOrder = arrayMove(localStages, oldIndex, newIndex);
      setLocalStages(newOrder);

      try {
        setIsSavingOrder(true);
        await reorderStages.mutateAsync(newOrder.map((s) => s.id));
        toast("Stage reordered successfully", "success");
      } catch (err: any) {
        // Rollback on error
        setLocalStages([...stages].filter((s) => !s.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
        toast(err?.message || "Failed to reorder stages", "error");
      } finally {
        setIsSavingOrder(false);
      }
      return;
    }

    // 2. Task Reordering (within the same stage only)
    if (activeIdStr.startsWith("task-") && overIdStr.startsWith("task-")) {
      const activeTaskId = activeIdStr.replace("task-", "");
      const overTaskId = overIdStr.replace("task-", "");

      const activeTaskItem = localTasks.find((t) => t.id === activeTaskId);
      const overTaskItem = localTasks.find((t) => t.id === overTaskId);
      if (!activeTaskItem || !overTaskItem) return;

      // Disallow cross-stage dragging to preserve business rules & data integrity
      if (activeTaskItem.stageId !== overTaskItem.stageId) {
        return;
      }

      const stageId = activeTaskItem.stageId;
      const stageTasks = localTasks
        .filter((t) => t.stageId === stageId && !t.isArchived)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

      const oldIndex = stageTasks.findIndex((t) => t.id === activeTaskId);
      const newIndex = stageTasks.findIndex((t) => t.id === overTaskId);
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;

      const reorderedStageTasks = arrayMove(stageTasks, oldIndex, newIndex);
      const otherTasks = localTasks.filter((t) => t.stageId !== stageId || t.isArchived);
      setLocalTasks([...otherTasks, ...reorderedStageTasks]);

      try {
        setIsSavingOrder(true);
        await reorderTasks.mutateAsync({
          stageId,
          orderedTaskIds: reorderedStageTasks.map((t) => t.id),
        });
        toast("Task reordered successfully", "success");
      } catch (err: any) {
        // Rollback on error
        setLocalTasks([...tasks].filter((t) => !t.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
        toast(err?.message || "Failed to reorder tasks", "error");
      } finally {
        setIsSavingOrder(false);
      }
    }
  };

  // ── Stage Actions ──────────────────────────────────────────────────────────

  const handleCreateStage = async () => {
    if (!newStageName.trim()) return;
    try {
      await createStage.mutateAsync({
        name: newStageName.trim(),
      });
      setNewStageName("");
      setIsAddingStage(false);
      toast("Stage created successfully", "success");
    } catch (err: any) {
      toast(err?.message || "Failed to create stage", "error");
    }
  };

  const handleRenameStage = async (stage: ProjectStage) => {
    if (!editingStageName.trim() || editingStageName.trim() === stage.name) {
      setEditingStageId(null);
      return;
    }
    try {
      await updateStage.mutateAsync({
        stageId: stage.id,
        data: {
          name: editingStageName.trim(),
          expectedUpdatedAt: stage.updatedAt,
        },
      });
      setEditingStageId(null);
      toast("Stage renamed", "success");
    } catch (err: any) {
      toast(err?.message || "Failed to update stage", "error");
    }
  };

  const handleMoveStage = async (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= localStages.length) return;

    const newOrder = arrayMove(localStages, index, targetIndex);
    setLocalStages(newOrder);

    try {
      setIsSavingOrder(true);
      await reorderStages.mutateAsync(newOrder.map((s) => s.id));
      toast("Stage reordered successfully", "success");
    } catch (err: any) {
      setLocalStages([...stages].filter((s) => !s.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
      toast(err?.message || "Failed to reorder stages", "error");
    } finally {
      setIsSavingOrder(false);
    }
  };

  const promptDeleteStage = (stage: ProjectStage) => {
    const stageTasks = getStageTasks(stage.id);
    const hasHistory =
      stage.status === "completed" ||
      stageTasks.some(
        (t) =>
          (t.status !== "future" && t.status !== "todo") ||
          (t.reviewCycles && t.reviewCycles.length > 0)
      );

    if (hasHistory) {
      setConfirmDialogState({
        isOpen: true,
        title: `Archive Stage "${stage.name}"?`,
        description: `This stage contains active tasks or execution history. It will be safely soft-archived to preserve time records and audit history. It will be excluded from active progression.`,
        isDestructive: false,
        confirmLabel: "Archive Stage",
        onConfirm: async () => {
          try {
            await deleteStage.mutateAsync({ stageId: stage.id, mode: "archive" });
            toast(`Stage "${stage.name}" archived`, "success");
          } catch (err: any) {
            toast(err?.message || "Failed to archive stage", "error");
          }
          setConfirmDialogState((prev) => ({ ...prev, isOpen: false }));
        },
      });
    } else {
      setConfirmDialogState({
        isOpen: true,
        title: `Delete Stage "${stage.name}"?`,
        description: `This unstarted stage has no execution history. It will be permanently removed.`,
        isDestructive: true,
        confirmLabel: "Delete Stage",
        onConfirm: async () => {
          try {
            await deleteStage.mutateAsync({ stageId: stage.id, mode: "hard" });
            toast(`Stage "${stage.name}" deleted`, "success");
          } catch (err: any) {
            toast(err?.message || "Failed to delete stage", "error");
          }
          setConfirmDialogState((prev) => ({ ...prev, isOpen: false }));
        },
      });
    }
  };

  // ── Task Actions ───────────────────────────────────────────────────────────

  const handleCreateTask = async (stageId: string) => {
    if (!newTaskTitle.trim()) return;
    try {
      await createTask.mutateAsync({
        stageId,
        title: newTaskTitle.trim(),
      });
      setNewTaskTitle("");
      setAddingTaskStageId(null);
      toast("Task created successfully", "success");
    } catch (err: any) {
      toast(err?.message || "Failed to create task", "error");
    }
  };

  const handleRenameTask = async (task: Task) => {
    if (!editingTaskTitle.trim() || editingTaskTitle.trim() === task.title) {
      setEditingTaskId(null);
      return;
    }
    try {
      await updateTask.mutateAsync({
        taskId: task.id,
        data: { title: editingTaskTitle.trim() },
      });
      setEditingTaskId(null);
      toast("Task renamed", "success");
    } catch (err: any) {
      toast(err?.message || "Failed to update task", "error");
    }
  };

  const handleMoveTask = async (stageId: string, index: number, direction: "up" | "down") => {
    const stageTasks = getStageTasks(stageId);
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= stageTasks.length) return;

    const reorderedStageTasks = arrayMove(stageTasks, index, targetIndex);
    const otherTasks = localTasks.filter((t) => t.stageId !== stageId || t.isArchived);
    setLocalTasks([...otherTasks, ...reorderedStageTasks]);

    try {
      setIsSavingOrder(true);
      await reorderTasks.mutateAsync({
        stageId,
        orderedTaskIds: reorderedStageTasks.map((t) => t.id),
      });
      toast("Task reordered successfully", "success");
    } catch (err: any) {
      setLocalTasks([...tasks].filter((t) => !t.isArchived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
      toast(err?.message || "Failed to reorder tasks", "error");
    } finally {
      setIsSavingOrder(false);
    }
  };

  const promptDeleteTask = (task: Task) => {
    const hasHistory =
      (task.status !== "future" && task.status !== "todo") ||
      (task.reviewCycles && task.reviewCycles.length > 0);

    if (hasHistory) {
      setConfirmDialogState({
        isOpen: true,
        title: `Archive Task "${task.title}"?`,
        description: `This task has active progress or reviews. It will be safely archived without losing time logs or audit history.`,
        isDestructive: false,
        confirmLabel: "Archive Task",
        onConfirm: async () => {
          try {
            await deleteTask.mutateAsync({ taskId: task.id, mode: "archive" });
            toast(`Task "${task.title}" archived`, "success");
          } catch (err: any) {
            toast(err?.message || "Failed to archive task", "error");
          }
          setConfirmDialogState((prev) => ({ ...prev, isOpen: false }));
        },
      });
    } else {
      setConfirmDialogState({
        isOpen: true,
        title: `Delete Task "${task.title}"?`,
        description: `Permanently delete this unstarted scope item? This cannot be undone.`,
        isDestructive: true,
        confirmLabel: "Delete Task",
        onConfirm: async () => {
          try {
            await deleteTask.mutateAsync({ taskId: task.id, mode: "hard" });
            toast(`Task "${task.title}" deleted`, "success");
          } catch (err: any) {
            toast(err?.message || "Failed to delete task", "error");
          }
          setConfirmDialogState((prev) => ({ ...prev, isOpen: false }));
        },
      });
    }
  };

  const handleAddSubtask = async (taskId: string) => {
    if (!newSubtaskTitle.trim()) return;
    try {
      await addSubtask.mutateAsync({
        taskId,
        title: newSubtaskTitle.trim(),
      });
      setNewSubtaskTitle("");
      setAddingSubtaskTaskId(null);
      setExpandedTaskIds((prev) => ({ ...prev, [taskId]: true }));
      toast("Subtask added", "success");
    } catch (err: any) {
      toast(err?.message || "Failed to add subtask", "error");
    }
  };

  return (
    <div
      className="pw-card"
      style={{
        padding: 24,
        display: "flex",
        flexDirection: "column",
        gap: 20,
        fontFamily: "var(--font-sans)",
        marginTop: 20,
      }}
    >
      {/* ── Editor Header ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          paddingBottom: 16,
          borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
        }}
      >
        <div>
          <div
            style={{
              fontSize: 11,
              fontWeight: 500,
              textTransform: "uppercase",
              letterSpacing: "0.08em",
              color: "#6FDC95",
              marginBottom: 4,
            }}
          >
            Scope of Work Editor
          </div>
          <div style={{ fontSize: 12, color: "#CFCAC4" }}>
            Customize stages and tasks for this project without modifying the original template.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {/* Saving Indicator */}
          {isSavingOrder && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                backgroundColor: "rgba(111, 220, 149, 0.12)",
                border: "1px solid rgba(111, 220, 149, 0.25)",
                borderRadius: 99,
                padding: "5px 12px",
                color: "#6FDC95",
                fontSize: 11,
                fontWeight: 500,
              }}
            >
              <Loader2 size={12} className="animate-spin" />
              <span>Saving order…</span>
            </div>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => setIsTemplateModalOpen(true)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                backgroundColor: "rgba(255, 255, 255, 0.12)",
                border: "none",
                color: "#FFFFFF",
                borderRadius: 99,
                padding: "7px 16px",
                fontSize: 12,
                fontWeight: 500,
                cursor: "pointer",
                transition: "opacity 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.opacity = "0.85";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.opacity = "1";
              }}
            >
              <Bookmark size={13} />
              <span>Save as Template</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
              border: "none",
              color: "#FFFFFF",
              borderRadius: 99,
              padding: "7px 18px",
              fontSize: 12,
              fontWeight: 500,
              cursor: "pointer",
              transition: "opacity 0.15s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.opacity = "0.9";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = "1";
            }}
          >
            <Check size={14} />
            <span>Done Editing</span>
          </button>
        </div>
      </div>

      {/* ── Stages List (Drag & Drop Context) ── */}
      {localStages.length === 0 ? (
        <div
          style={{
            padding: "32px 16px",
            textAlign: "center",
            color: "#9E9891",
            fontSize: 13,
            backgroundColor: "rgba(0, 0, 0, 0.22)",
            borderRadius: 8,
            border: "1px dashed rgba(255, 255, 255, 0.08)",
          }}
        >
          No active stages. Add a stage to begin defining the scope of work.
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext
            items={localStages.map((s) => `stage-${s.id}`)}
            strategy={verticalListSortingStrategy}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {localStages.map((stage, stageIdx) => {
                const stageTasks = getStageTasks(stage.id);
                const isFirstStage = stageIdx === 0;
                const isLastStage = stageIdx === localStages.length - 1;

                return (
                  <SortableStageRow
                    key={stage.id}
                    stage={stage}
                    stageIdx={stageIdx}
                    stageTasks={stageTasks}
                    isFirstStage={isFirstStage}
                    isLastStage={isLastStage}
                    canEdit={canEdit}
                    isSavingOrder={isSavingOrder}
                    editingStageId={editingStageId}
                    editingStageName={editingStageName}
                    setEditingStageId={setEditingStageId}
                    setEditingStageName={setEditingStageName}
                    handleRenameStage={handleRenameStage}
                    handleMoveStage={handleMoveStage}
                    promptDeleteStage={promptDeleteStage}
                    deleteStagePending={deleteStage.isPending}
                  >
                    {/* Sortable Tasks Context for this Stage */}
                    {stageTasks.length === 0 ? (
                      <div style={{ fontSize: 12, color: "#9E9891", fontStyle: "italic", padding: "4px 0" }}>
                        No tasks in this stage.
                      </div>
                    ) : (
                      <SortableContext
                        items={stageTasks.map((t) => `task-${t.id}`)}
                        strategy={verticalListSortingStrategy}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {stageTasks.map((task, taskIdx) => (
                            <SortableTaskRow
                              key={task.id}
                              task={task}
                              taskIdx={taskIdx}
                              stageIdx={stageIdx}
                              stageId={stage.id}
                              isFirstTask={taskIdx === 0}
                              isLastTask={taskIdx === stageTasks.length - 1}
                              canEdit={canEdit}
                              isSavingOrder={isSavingOrder}
                              editingTaskId={editingTaskId}
                              editingTaskTitle={editingTaskTitle}
                              setEditingTaskId={setEditingTaskId}
                              setEditingTaskTitle={setEditingTaskTitle}
                              handleRenameTask={handleRenameTask}
                              handleMoveTask={handleMoveTask}
                              promptDeleteTask={promptDeleteTask}
                              expandedTaskIds={expandedTaskIds}
                              setExpandedTaskIds={setExpandedTaskIds}
                              addingSubtaskTaskId={addingSubtaskTaskId}
                              setAddingSubtaskTaskId={setAddingSubtaskTaskId}
                              newSubtaskTitle={newSubtaskTitle}
                              setNewSubtaskTitle={setNewSubtaskTitle}
                              handleAddSubtask={handleAddSubtask}
                              deleteTaskPending={deleteTask.isPending}
                            />
                          ))}
                        </div>
                      </SortableContext>
                    )}

                    {/* Add Task Button or Form */}
                    {canEdit && addingTaskStageId === stage.id ? (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginTop: 4,
                        }}
                      >
                        <input
                          type="text"
                          placeholder="Task title..."
                          value={newTaskTitle}
                          onChange={(e) => setNewTaskTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleCreateTask(stage.id);
                            if (e.key === "Escape") setAddingTaskStageId(null);
                          }}
                          autoFocus
                          style={{
                            backgroundColor: "rgba(0, 0, 0, 0.35)",
                            border: "1px solid rgba(255, 255, 255, 0.08)",
                            borderRadius: 6,
                            padding: "6px 10px",
                            fontSize: 13,
                            color: "#FFFFFF",
                            outline: "none",
                            flex: 1,
                            maxWidth: 320,
                            fontFamily: "var(--font-sans)",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleCreateTask(stage.id)}
                          disabled={createTask.isPending}
                          style={{
                            background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                            border: "none",
                            borderRadius: 99,
                            color: "#ffffff",
                            padding: "6px 14px",
                            fontSize: 12,
                            fontWeight: 500,
                            cursor: createTask.isPending ? "not-allowed" : "pointer",
                          }}
                        >
                          {createTask.isPending ? "Adding..." : "Add Task"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingTaskStageId(null)}
                          style={{
                            backgroundColor: "transparent",
                            border: "1px solid rgba(255, 255, 255, 0.08)",
                            borderRadius: 99,
                            color: "#CFCAC4",
                            padding: "6px 12px",
                            fontSize: 12,
                            cursor: "pointer",
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingTaskStageId(stage.id);
                            setNewTaskTitle("");
                          }}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            backgroundColor: "transparent",
                            border: "1px dashed rgba(255, 255, 255, 0.15)",
                            borderRadius: 99,
                            color: "#CFCAC4",
                            padding: "5px 14px",
                            fontSize: 11,
                            fontWeight: 500,
                            cursor: "pointer",
                            alignSelf: "flex-start",
                            marginTop: 4,
                            transition: "all 0.15s ease",
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.color = "#FFFFFF";
                            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.3)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.color = "#CFCAC4";
                            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.15)";
                          }}
                        >
                          <Plus size={12} />
                          <span>Add Task</span>
                        </button>
                      )
                    )}
                  </SortableStageRow>
                );
              })}
            </div>
          </SortableContext>

          {/* Floating Drag Overlay Preview */}
          <DragOverlay>
            {activeStage ? (
              <div
                style={{
                  backgroundColor: "#1C1A18",
                  border: "1px solid #6FDC95",
                  borderRadius: 10,
                  padding: 16,
                  boxShadow: "0 14px 36px rgba(0, 0, 0, 0.85)",
                  color: "#FFFFFF",
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  cursor: "grabbing",
                }}
              >
                <GripVertical size={16} color="#6FDC95" />
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#6FDC95",
                    backgroundColor: "rgba(111, 220, 149, 0.15)",
                    padding: "2px 8px",
                    borderRadius: 6,
                  }}
                >
                  STAGE
                </span>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{activeStage.name}</span>
                <span style={{ fontSize: 12, color: "#8C8C8C", marginLeft: "auto" }}>
                  ({getStageTasks(activeStage.id).length} tasks)
                </span>
              </div>
            ) : activeTask ? (
              <div
                style={{
                  backgroundColor: "#1C1A18",
                  border: "1px solid #6FDC95",
                  borderRadius: 8,
                  padding: "10px 14px",
                  boxShadow: "0 10px 28px rgba(0, 0, 0, 0.85)",
                  color: "#FFFFFF",
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  cursor: "grabbing",
                }}
              >
                <GripVertical size={14} color="#6FDC95" />
                <span style={{ fontSize: 13, color: "#F3F1EE", fontWeight: 500 }}>
                  {activeTask.title}
                </span>
                {activeTask.subtasks && activeTask.subtasks.length > 0 && (
                  <span style={{ fontSize: 11, color: "#8C8C8C", marginLeft: "auto" }}>
                    {activeTask.subtasks.length} subtasks
                  </span>
                )}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* ── Add New Stage Form ── */}
      {canEdit && (
        <div style={{ marginTop: 8 }}>
          {isAddingStage ? (
            <div
              style={{
                backgroundColor: "rgba(0, 0, 0, 0.22)",
                border: "1px solid rgba(255, 255, 255, 0.06)",
                borderRadius: 10,
                padding: 16,
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 500, color: "#FFFFFF" }}>
                Add New Project Stage
              </div>
              <input
                type="text"
                placeholder="Stage name (e.g. Concept Design, Statutory Approvals)..."
                value={newStageName}
                onChange={(e) => setNewStageName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateStage();
                  if (e.key === "Escape") setIsAddingStage(false);
                }}
                autoFocus
                style={{
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 8,
                  padding: "9px 12px",
                  fontSize: 13,
                  color: "#FFFFFF",
                  outline: "none",
                  fontFamily: "var(--font-sans)",
                }}
              />
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setIsAddingStage(false)}
                  style={{
                    backgroundColor: "transparent",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 99,
                    color: "#CFCAC4",
                    padding: "6px 16px",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleCreateStage}
                  disabled={createStage.isPending || !newStageName.trim()}
                  style={{
                    background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                    border: "none",
                    borderRadius: 99,
                    color: "#ffffff",
                    padding: "6px 18px",
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: createStage.isPending || !newStageName.trim() ? "not-allowed" : "pointer",
                    opacity: !newStageName.trim() ? 0.5 : 1,
                  }}
                >
                  {createStage.isPending ? "Creating..." : "Create Stage"}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setIsAddingStage(true);
                setNewStageName("");
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                backgroundColor: "rgba(111, 220, 149, 0.12)",
                border: "1px dashed rgba(111, 220, 149, 0.3)",
                borderRadius: 99,
                color: "#6FDC95",
                padding: "8px 18px",
                fontSize: 12,
                fontWeight: 500,
                cursor: "pointer",
                width: "100%",
                justifyContent: "center",
                transition: "all 0.15s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = "rgba(111, 220, 149, 0.2)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = "rgba(111, 220, 149, 0.12)";
              }}
            >
              <Plus size={14} />
              <span>Add Stage</span>
            </button>
          )}
        </div>
      )}

      {/* Confirmation Dialog for Safe Delete / Archive */}
      <ConfirmDialog
        isOpen={confirmDialogState.isOpen}
        title={confirmDialogState.title}
        description={confirmDialogState.description}
        isDestructive={confirmDialogState.isDestructive}
        confirmLabel={confirmDialogState.confirmLabel}
        onConfirm={confirmDialogState.onConfirm}
        onCancel={() => setConfirmDialogState((prev) => ({ ...prev, isOpen: false }))}
      />

      {/* Save as Template Modal */}
      <SaveAsTemplateModal
        isOpen={isTemplateModalOpen}
        onClose={() => setIsTemplateModalOpen(false)}
        projectId={projectId}
        firmId={firmId}
        projectName={projectName}
      />
    </div>
  );
}
