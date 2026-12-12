"use client";

import React, { useState, useEffect, KeyboardEvent, ChangeEvent } from "react";
import { Drawer } from "../../components/shared/Drawer";
import { StatusBadge } from "../../components/shared/StatusBadge";
import { Avatar } from "../../components/shared/Avatar";
import { useTaskStore } from "../../lib/store/task.store";
import { useFirmStore } from "../../lib/store/firm.store";
import { useAuthStore } from "../../lib/store/auth.store";
import { getSubtaskProgress, formatDurationSeconds, getTaskActionState, formatWaiting } from "@/lib/task-utils";
import { describeSequenceBlocker } from "@/lib/task-sequence";
import { TaskActionIndicator, RevisionChip, ClientRevisionBadge } from "@/components/tasks/TaskActionIndicator";
import { ClientRevisionPanel } from "@/components/tasks/ClientRevisionPanel";
import { TaskComments } from "@/components/tasks/TaskComments";
import { useTaskClientRevisions } from "@/hooks/useClientRevisions";
import { useTasks, useTask, useUpdateTask, useDeleteTask, useAssignTaskSequence, useAssignTaskAssignee, useReleaseTask, useRelockTask, useTaskHistory, useSubmitTaskForReviewSequence, useApproveTaskSequence, useRequestTaskRevisionSequence, useStartTaskSequence, useReviewTask, useOverrideTask, useAddSubtask, useToggleSubtask } from "@/hooks/useTasks";
import { useProjects } from "@/hooks/useProjects";
import { useStaff } from "@/hooks/useStaff";
import { useProjectStore } from "../../lib/store/project.store";
import { toast } from "../../lib/store/toast.store";
import { useRequestStore } from "../../lib/store/request.store";
import { format, differenceInCalendarDays, parseISO } from "date-fns";
import { useHolidays } from "@/hooks/useHolidays";
import { isWorkingDay, getNextWorkingDay } from "@/lib/working-days";
import { CancelTaskDialog } from "@/components/tasks/CancelTaskDialog";
import { DeleteTaskDialog } from "@/components/tasks/DeleteTaskDialog";
import { ArchiveTaskDialog } from "@/components/tasks/ArchiveTaskDialog";
import type { Task } from "@/lib/store/types";
import {
  Plus, X, Check, AlertTriangle, ChevronDown, UserCheck, Trash2, Ban, Link2, Maximize2, Minimize2, Play,
} from "lucide-react";
import {
  useIsWideViewport,
  cardStyle,
  cardTitleStyle,
  ghostBtnStyle,
  footerGhostStyle,
  primaryBtnStyle as sharedPrimaryBtnStyle,
} from "@/components/project/project-form-parts";

const VIEW_KEY = "archos.taskDrawer.view";
/** Wide (two-column) view unless the person chose the narrow one. */
function readTaskViewPref(): boolean {
  try {
    return typeof window === "undefined" || window.localStorage.getItem(VIEW_KEY) !== "narrow";
  } catch {
    return true;
  }
}

interface TaskDrawerProps {
  taskId: string | null;
  onClose: () => void;
  readonly?: boolean;
}

/**
 * The persisted priority vocabulary is low / normal / high. Older rows and templates may carry
 * "medium" (= normal) or "urgent" (= high); show those as the level they are treated as everywhere else.
 */
function normalizePriority(p: string | null | undefined): "low" | "normal" | "high" {
  if (p === "low") return "low";
  if (p === "high" || p === "urgent") return "high";
  return "normal";
}

// ─── Reassign dropdown ──────────────────────────────────────────────────────

function ReassignControl({
  currentAssigneeId,
  currentAssignee,
  isAssigneeInactive,
  teamMembers,
  onReassign,
  disabled,
}: {
  currentAssigneeId?: string;
  currentAssignee?: { id?: string; name?: string; avatarColor?: string; avatarInitials?: string; designation?: string };
  isAssigneeInactive?: boolean;
  teamMembers: { id: string; name: string; avatarColor: string; avatarInitials: string; designation: string }[];
  onReassign: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const matched = teamMembers.find((u) => u.id === currentAssigneeId);
  const current = matched || currentAssignee;

  return (
    <div style={{ position: "relative" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
          Assignee
        </span>
        {!disabled && (
          <button
            onClick={() => setOpen((v) => !v)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              background: "transparent",
              border: "none",
              color: "var(--color-accent)",
              fontSize: "11px",
              cursor: "pointer",
              padding: "2px 4px",
              borderRadius: "var(--radius-sm)",
            }}
          >
            <UserCheck size={11} strokeWidth={1.5} />
            Reassign
          </button>
        )}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginTop: 6,
          padding: isAssigneeInactive ? "4px 6px" : 0,
          background: "transparent",
          border: isAssigneeInactive ? "1px solid rgba(255, 154, 143, 0.4)" : "1px solid transparent",
          borderRadius: "var(--radius-sm)",
          cursor: disabled ? "default" : "pointer",
        }}
        onClick={() => !disabled && setOpen((v) => !v)}
      >
        <Avatar
          name={current?.name || "Unassigned"}
          color={current?.avatarColor}
          initials={current?.avatarInitials}
          size="sm"
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <p style={{ margin: 0, fontSize: 15, fontWeight: 500, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {current?.name || "Unassigned"}
              {current?.designation && (
                <span style={{ fontSize: 12, fontWeight: 400, color: "var(--color-text-muted)" }}> · {current.designation}</span>
              )}
            </p>
            {isAssigneeInactive && (
              <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "rgba(255, 154, 143, 0.15)", color: "#FF9A8F", border: "1px solid rgba(255, 154, 143, 0.3)" }}>
                Inactive
              </span>
            )}
          </div>
        </div>
        {!disabled && <ChevronDown size={13} color="var(--color-text-muted)" strokeWidth={1.5} />}
      </div>

      {open && (
        <>
          {/* Backdrop */}
          <div
            style={{ position: "fixed", inset: 0, zIndex: 10 }}
            onClick={() => setOpen(false)}
          />
          <div
            style={{
              position: "absolute",
              top: "100%",
              left: 0,
              right: 0,
              marginTop: 4,
              background: "var(--color-bg-card)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius-md)",
              boxShadow: "var(--shadow-card)",
              zIndex: 20,
              maxHeight: 220,
              overflowY: "auto",
            }}
          >
            {teamMembers.map((u) => (
              <button
                key={u.id}
                onClick={() => {
                  onReassign(u.id);
                  setOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  padding: "8px 12px",
                  background: u.id === currentAssigneeId ? "var(--color-bg-input)" : "transparent",
                  border: "none",
                  borderBottom: "1px solid var(--color-border)",
                  cursor: "pointer",
                  textAlign: "left",
                  transition: "background var(--duration-fast)",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "var(--color-bg-card-hover)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = u.id === currentAssigneeId ? "var(--color-bg-input)" : "transparent"; }}
              >
                <Avatar name={u.name} color={u.avatarColor} initials={u.avatarInitials} size="sm" />
                <div>
                  <p style={{ margin: 0, fontSize: "13px", color: "var(--color-text-primary)" }}>{u.name}</p>
                  <p style={{ margin: 0, fontSize: 10, color: "var(--color-text-muted)" }}>{u.designation}</p>
                </div>
                {u.id === currentAssigneeId && (
                  <Check size={12} color="var(--color-accent)" style={{ marginLeft: "auto" }} />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── TaskDrawer ─────────────────────────────────────────────────────────────

export function TaskDrawer({ taskId, onClose, readonly }: TaskDrawerProps) {
  const authUser = useAuthStore((s) => s.user);
  const authFirm = useAuthStore((s) => s.firm);
  const firmId = authUser?.firmId || "";
  const { data: tasks = [] } = useTasks(firmId);
  const listTask = tasks.find((t) => t.id === taskId);
  // Perf audit C7: admin/accounts list rows are slim (no subtasks array, no description). For those, load the
  // full task from GET /tasks/[taskId] and keep description/subtask editing disabled until it has arrived, so a
  // description can never be overwritten with an empty value that was only "empty" because it was not loaded yet.
  const isSlim = !!listTask && !Array.isArray(listTask.subtasks);
  // A task that is not in the firm list (e.g. an UNASSIGNED task of a future milestone, which the assigned-only
  // list omits) is loaded by id so Admin / Team Lead can open it and assign it.
  const needsDetail = isSlim || (!listTask && !!taskId);
  // A locked ('future') or ready ('todo') task also loads the detail, only to read WHY it is locked (sequenceBlocker) or
  // whether it was released early (releasedEarly). Nothing else changes.
  const { data: detail, isError: detailError } = useTask(firmId, taskId ?? "", {
    enabled: needsDetail || listTask?.status === "future" || listTask?.status === "todo",
  });
  const detailReady = !needsDetail || !!detail;
  const task = React.useMemo(
    () => (listTask ? (isSlim && detail ? { ...listTask, ...detail } : listTask) : (detail as unknown as Task | undefined)),
    [listTask, detail, isSlim]
  );

    const assignTaskMut = useAssignTaskSequence(firmId);
  const assignAssigneeMut = useAssignTaskAssignee(firmId);
  const releaseMut = useReleaseTask(firmId);
  const relockMut = useRelockTask(firmId);
  const [confirmRelease, setConfirmRelease] = useState(false);
  // Server-side history, work sessions and timing summary (authoritative; nothing here starts a task).
  const { data: history } = useTaskHistory(firmId, taskId ?? "", { enabled: !!taskId });
  // Post-completion client revisions (only requested for a completed task; same query the panel uses, so it is deduped).
  const { data: clientRev } = useTaskClientRevisions(firmId, taskId ?? "", { enabled: !!taskId && task?.status === "completed" });
  const startTaskMut = useStartTaskSequence(firmId);
  const submitReviewMut = useSubmitTaskForReviewSequence(firmId);
  const approveTaskMut = useApproveTaskSequence(firmId);
  const requestRevisionMut = useRequestTaskRevisionSequence(firmId);
  const updateTaskMut = useUpdateTask(firmId, authUser?.id || "");
  const deleteTaskMut = useDeleteTask(firmId, authUser?.id || "");
  const reviewTaskMut = useReviewTask(firmId, authUser?.id || "");
  const overrideTaskMut = useOverrideTask(firmId);
  const addSubtaskMut = useAddSubtask(firmId);
  const toggleSubtaskMut = useToggleSubtask(firmId);
  const zustandUsers = useFirmStore((s) => s.users);
  const { data: staffUsers = [] } = useStaff(firmId);
  const { data: apiProjects = [] } = useProjects(firmId);
  const storeProjects = useProjectStore((s) => s.projects);
  const users = staffUsers.length > 0 ? staffUsers : zustandUsers;
  const projects = apiProjects.length > 0 ? apiProjects : storeProjects;

  const [titleEdit, setTitleEdit] = useState(task?.title || "");
  const [descEdit, setDescEdit] = useState(task?.description || "");
  const [newSubtask, setNewSubtask] = useState("");
  const [isAddingSubtask, setIsAddingSubtask] = useState(false);
  const [pendingDate, setPendingDate] = useState<string | null>(null);
  const [pendingPriority, setPendingPriority] = useState<string | null>(null);
  const [pendingAssigneeId, setPendingAssigneeId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isArchiveModalOpen, setIsArchiveModalOpen] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState("");
  const [pendingTags, setPendingTags] = useState<string[] | null>(null);
  const [tagInput, setTagInput] = useState("");
  const savedTags = task?.tags ?? [];
  const tagsChanged = pendingTags !== null && pendingTags.join("\u0000") !== savedTags.join("\u0000");
  const hasPendingChanges = pendingDate !== null || pendingPriority !== null || pendingAssigneeId !== null || tagsChanged || titleEdit !== (task?.title || '') || descEdit !== (task?.description || '');

  // Closing (X, Esc, backdrop) with unsaved edits asks first — title/description/date/priority/assignee are only
  // saved by the Apply button, so a stray Esc or backdrop click would silently discard them.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const showDiscardConfirm = confirmDiscard && hasPendingChanges && !readonly;
  const requestClose = () => {
    if (hasPendingChanges && !readonly && !isSaving) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const { data: holidaysData } = useHolidays(firmId);
  const calendar = React.useMemo(() => {
    return holidaysData?.calendar || {
      workweekDays: authFirm?.workweekDays || [1, 2, 3, 4, 5],
      saturdayPolicy: (authFirm as any)?.saturdayPolicy || "all_off",
      holidays: [],
      timezone: authFirm?.timezone || "Asia/Kolkata",
    };
  }, [holidaysData, authFirm]);

  const effectiveDate = pendingDate !== null ? pendingDate : (task?.dueDate ? task.dueDate.split('T')[0] : '');
  const isDateWorking = React.useMemo(() => {
    if (!effectiveDate) return { isWorking: true };
    return isWorkingDay(effectiveDate, calendar);
  }, [effectiveDate, calendar]);

  const nextWorkingDate = React.useMemo(() => {
    if (!effectiveDate || isDateWorking.isWorking) return null;
    return format(getNextWorkingDay(effectiveDate, calendar), "yyyy-MM-dd");
  }, [effectiveDate, isDateWorking, calendar]);

  useEffect(() => {
    if (task) {
      setTitleEdit(task.title);
      setDescEdit(task.description || "");
    }
  }, [task]);

  const project = projects.find((p) => p.id === task?.projectId);

  // Active project staff ids derived from project.staffMembers (database relation) or project.staffIds (legacy store)
  const projectActiveStaffIds = React.useMemo(() => {
    if (project?.staffMembers && Array.isArray(project.staffMembers)) {
      return project.staffMembers
        .filter((m) => m.status === "active")
        .map((m) => m.userId || m.user?.id)
        .filter((id): id is string => Boolean(id));
    }
    return project?.staffIds;
  }, [project]);

  // Layout: wide two-column view on large screens (remembered), live work timer, small menus.
  const wideViewport = useIsWideViewport();
  const [expandedPref, setExpandedPref] = useState<boolean>(readTaskViewPref);
  const wide = expandedPref && wideViewport;
  const toggleWide = () => {
    const next = !expandedPref;
    setExpandedPref(next);
    try { window.localStorage.setItem(VIEW_KEY, next ? "wide" : "narrow"); } catch { /* private mode */ }
  };
  const [descEditing, setDescEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const running = !!history?.summary.hasOpenSession;
  const [now, setNow] = useState(() => Date.now());
  const [timeBase, setTimeBase] = useState<{ h: unknown; at: number } | null>(null);
  if (history && timeBase?.h !== history) setTimeBase({ h: history, at: now });
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  if (!task) return null;

  const stage = project?.stages.find((s) => s.id === task.stageId);
  const assignee = (task as Task & { assignee?: { id: string; name: string; avatarColor?: string; avatarInitials?: string; status?: string; designation?: string } }).assignee
    || users.find((u) => u.id === task.assigneeId);
  const subtaskProgress = getSubtaskProgress(task);

  const isAssigneeInactive = Boolean(
    task.assigneeId && (
      (assignee && (assignee as any).status && (assignee as any).status !== "active") ||
      (project?.inactiveStaffIds && project.inactiveStaffIds.includes(task.assigneeId))
    )
  );

  const isAdminOrLead = authUser?.role === "admin" || authUser?.role === "team_lead";
  // Release / lock-again controls: Admin, or the Team Lead of THIS project. The server enforces the same rule.
  const canRelease = !readonly && (authUser?.role === "admin" || (authUser?.role === "team_lead" && project?.teamLeadId === authUser?.id));
  const releasedEarly = detail?.releasedEarly ?? null;
  const taskNeverStarted = !(task as Task & { startedAt?: string }).startedAt && (history?.summary.sessionCount ?? 0) === 0;
  // Team leads cannot decide their own submission (admins keep the existing exception; the server enforces both).
  const isOwnSubmission = task.assigneeId === authUser?.id && authUser?.role !== "admin";

  // Team members for reassign: all active staff on this project
  const teamMembers = users.filter(
    (u) =>
      u.status === "active" &&
      u.role === "staff" &&
      (projectActiveStaffIds ? projectActiveStaffIds.includes(u.id) : true) &&
      !(project?.inactiveStaffIds && project.inactiveStaffIds.includes(u.id))
  );

  const handleTitleBlur = () => {
    if (titleEdit.trim() === "") {
      setTitleEdit(task.title);
    }
  };

  const handleDescBlur = () => {
    // description saved via Apply button
  };

  const handleStatusChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value as any;
    // updateTaskLocal(task.id, { status: val });
    updateTaskMut.mutateAsync({ taskId: task.id, data: { status: val } });
    toast("Status updated", "success");
  };

  const handlePriorityChange = (e: ChangeEvent<HTMLSelectElement>) => {
    // Picking the task's current (normalized) level is not a change.
    setPendingPriority(e.target.value === normalizePriority(task.priority) ? null : e.target.value);
  };

  const handleDateChange = (e: ChangeEvent<HTMLInputElement>) => {
    setPendingDate(e.target.value);
  };


  const handleAssignActiveTask = async () => {
    const projectStaffIds = (project?.staffIds ?? []).filter((id: string) => id !== project?.teamLeadId);
    const finalAssigneeId = pendingAssigneeId || (projectStaffIds.length === 1 ? projectStaffIds[0] : undefined);
    if (projectStaffIds.length === 0) {
      toast("Assignment Pending — Select a Team member", "error");
      return;
    }
    if (projectStaffIds.length > 1 && !finalAssigneeId) {
      toast("Assignment Pending — Select a Team member", "error");
      return;
    }
    setIsSaving(true);
    try {
      const parsedDate = pendingDate ? new Date(pendingDate) : null;
      if (pendingDate && (!parsedDate || Number.isNaN(parsedDate.getTime()))) {
        toast("Invalid due date", "error");
        return;
      }
      if (pendingDate) {
        const check = isWorkingDay(pendingDate, calendar);
        if (!check.isWorking) {
          toast(`Cannot set due date to a non-working day (${check.reason}). Please select a valid working day.`, "error");
          return;
        }
      }
      await assignTaskMut.mutateAsync({
        taskId: task.id,
        dueDate: parsedDate ? parsedDate.toISOString() : null,
        assigneeId: finalAssigneeId,
        priority: pendingPriority || undefined,
      });
      // The assignment endpoint only saves assignee / due date / priority; save any other edits (title, description,
      // tags) too so "Save Changes" never silently drops them.
      const extra: Partial<Task> = {};
      if (titleEdit.trim() !== "" && titleEdit !== task.title) extra.title = titleEdit;
      if (descEdit !== (task.description || "")) extra.description = descEdit;
      if (tagsChanged && pendingTags) extra.tags = pendingTags;
      if (Object.keys(extra).length > 0) {
        await updateTaskMut.mutateAsync({ taskId: task.id, data: extra });
      }
      toast("Task assigned successfully", "success");
      setPendingDate(null);
      setPendingPriority(null);
      setPendingAssigneeId(null);
      setPendingTags(null);
      onClose();
    } catch (err: any) {
      toast(err.message || "Failed to assign task", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartWork = async () => {
    setIsSaving(true);
    try {
      await startTaskMut.mutateAsync({ taskId: task.id });
      toast("Task started", "success");
    } catch (err: any) {
      toast(err.message || "Failed to start task", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleGiveForReview = async () => {
    setIsSaving(true);
    try {
      await submitReviewMut.mutateAsync({ taskId: task.id });
      toast("Task submitted for review", "success");
      onClose();
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleApprove = async () => {
    setIsSaving(true);
    try {
      await approveTaskMut.mutateAsync({ taskId: task.id });
      toast("Task approved and completed", "success");
      onClose();
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRequestRevision = async () => {
    const remark = prompt("Enter revision remark:");
    if (!remark) return;
    const dateStr = prompt("Enter new due date (YYYY-MM-DD):", pendingDate || "");
    if (!dateStr) return;
    setIsSaving(true);
    try {
      await requestRevisionMut.mutateAsync({ taskId: task.id, remark, newDueDate: new Date(dateStr).toISOString() });
      toast("Revision requested", "success");
      onClose();
    } catch (err: any) {
      toast(err.message, "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleApply = async () => {
    if (!detailReady) return; // never save before the description has been loaded

    const patch: Record<string, any> = {};
    if (titleEdit.trim() !== "" && titleEdit !== task.title) patch.title = titleEdit;
    if (descEdit !== (task.description || "")) patch.description = descEdit;
    if (pendingDate !== null) {
      if (pendingDate) {
        const check = isWorkingDay(pendingDate, calendar);
        if (!check.isWorking) {
          toast(`Cannot set due date to a non-working day (${check.reason}). Please select a valid working day.`, "error");
          return;
        }
      }
      patch.dueDate = pendingDate;
    }
    if (pendingPriority !== null) patch.priority = pendingPriority;
    if (tagsChanged) patch.tags = pendingTags;
    if (Object.keys(patch).length === 0 && pendingAssigneeId === null) return;
    setIsSaving(true);
    try {
      // Assignee changes use the dedicated assignment endpoint: it only changes the assignee (never the status,
      // progress, due date or milestone), for a task of any milestone.
      if (pendingAssigneeId !== null) {
        await assignAssigneeMut.mutateAsync({ taskId: task.id, assigneeId: pendingAssigneeId });
      }
      if (Object.keys(patch).length > 0) {
        await updateTaskMut.mutateAsync({ taskId: task.id, data: patch });
      }
      setPendingDate(null);
      setPendingPriority(null);
      setPendingAssigneeId(null);
      setPendingTags(null);
      toast("Changes saved", "success");
    } catch (err: any) {
      toast(err.message || "Failed to save changes", "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddSubtask = () => {
    if (newSubtask.trim()) {
      addSubtaskMut.mutateAsync({ taskId: task.id, data: {
        title: newSubtask,
        createdById: authUser?.id || "",
        assignedToId: authUser?.id || "",
      } });
      setNewSubtask("");
      setIsAddingSubtask(false);
    }
  };

  const handleSubtaskKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") handleAddSubtask();
    if (e.key === "Escape") {
      e.preventDefault(); // cancel only the inline subtask input, not the whole drawer
      setIsAddingSubtask(false);
      setNewSubtask("");
    }
  };

  const handleDeleteSubtask = (subtaskId: string) => {
    const newSubtasks = (task.subtasks ?? []).filter((s) => s.id !== subtaskId);
    updateTaskMut.mutateAsync({ taskId: task.id, data: { subtasks: newSubtasks } });
  };

  // Tags: edited locally, saved with the rest of the pending changes (Apply Changes / Save Changes).
  const MAX_TAGS = 10;
  const MAX_TAG_LENGTH = 24;
  const tagList = pendingTags ?? savedTags;
  const commitTag = (raw: string) => {
    const t = raw.trim().replace(/^#+/, "").slice(0, MAX_TAG_LENGTH).trim();
    setTagInput("");
    if (!t) return;
    if (tagList.length >= MAX_TAGS) {
      toast(`A task can have at most ${MAX_TAGS} tags`, "error");
      return;
    }
    if (tagList.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    setPendingTags([...tagList, t]);
  };
  const removeTag = (tag: string) => setPendingTags(tagList.filter((x) => x !== tag));

  const handleReassign = (assigneeId: string) => {
    // Store as pending — saved when Apply Changes is clicked
    setPendingAssigneeId(assigneeId);
  };

  const statusOptions = [
    { value: "todo", label: "To Do" },
    { value: "in_progress", label: "In Progress" },
    { value: "review", label: "Review" },
    ...(isAdminOrLead ? [{ value: "approved", label: "Approved" }] : []),
    { value: "done", label: "Done" },
    { value: "blocked", label: "Blocked" },
  ];

  const hasPendingCR = !!task.pendingChangeRequestId;

  // Overdue marker: saved due date is before today and the task is still open (shown next to the status, never colour alone).
  const daysOverdue =
    task.dueDate && !["done", "approved", "completed", "cancelled", "archived"].includes(task.status)
      ? differenceInCalendarDays(new Date(), parseISO(task.dueDate.slice(0, 10)))
      : 0;

  // ── Who may do what (unchanged rules; only the layout is new) ─────────────
  const actionState = getTaskActionState(task.status);
  const latestRev = history?.revisions?.length ? history.revisions[history.revisions.length - 1] : null;
  const waitingSecs = history && history.lastSubmittedAt && actionState.key === "in_review"
    ? Math.max(0, Math.round((new Date(history.serverNow).getTime() - new Date(history.lastSubmittedAt).getTime()) / 1000))
    : null;
  const startedAt = (task as Task & { startedAt?: string }).startedAt || history?.summary.firstStartedAt || task.startDate || null;
  const hasStarted = !!(task as Task & { startedAt?: string }).startedAt || (history?.summary.sessionCount ?? 0) > 0;
  // Staff self-service (same conditions as before): start / resume and submit for review.
  const staffCanStart = !isAdminOrLead && !!readonly && task.assigneeId === authUser?.id && (
    ["active", "todo", "assigned", "revision_requested"].includes(task.status) ||
    (task.status === "in_progress" && history?.summary.hasOpenSession === false)
  );
  const staffCanSubmit = !isAdminOrLead && !!readonly && task.status === "in_progress";
  const showReview = isAdminOrLead && ["review", "submitted_for_review"].includes(task.status);
  const canManage = isAdminOrLead && !readonly;
  const canCancel = canManage && task.status !== "cancelled" && !["completed", "approved", "done"].includes(task.status);
  const canArchive = canManage && !task.isArchived;
  const canDelete = canManage && !task.assigneeId && ["future", "todo", "active"].includes(task.status);

  const runSecs = history
    ? history.summary.totalSeconds + (running && timeBase ? Math.max(0, Math.floor((now - timeBase.at) / 1000)) : 0)
    : 0;
  const clock = (s: number) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  };

  // Progress stepper: Assigned → In progress → In review → Approved
  const stepIndex = actionState.key === "completed" ? 4 : actionState.key === "in_review" ? 2 : actionState.key === "in_progress" || actionState.key === "rework" ? 1 : 0;
  const steps = ["Assigned", "In progress", "In review", "Approved"];

  const busy = isSaving;
  const runAction = async (fn: () => Promise<unknown>, ok: string, fail: string, close = false) => {
    setIsSaving(true);
    try {
      await fn();
      toast(ok, "success");
      if (close) onClose();
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : fail, "error");
    } finally {
      setIsSaving(false);
    }
  };

  // ── Styles ────────────────────────────────────────────────────────────────
  const card: React.CSSProperties = { ...cardStyle, display: "flex", flexDirection: "column", gap: 12, minWidth: 0 };
  const infoCard: React.CSSProperties = {
    background: "var(--color-bg-input)",
    border: "1px solid var(--color-border)",
    borderRadius: 12,
    padding: "12px 14px",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: 4,
  };
  const infoLabel: React.CSSProperties = { fontSize: 12, color: "var(--color-text-muted)" };
  const infoValue: React.CSSProperties = { fontSize: 15, fontWeight: 500, color: "var(--color-text-primary)" };
  const smallBtn: React.CSSProperties = { ...ghostBtnStyle, padding: "7px 14px", color: "var(--color-text-primary)", whiteSpace: "nowrap" };
  const footerBtn: React.CSSProperties = { ...footerGhostStyle, padding: "10px 16px", opacity: busy ? 0.6 : 1, cursor: busy ? "not-allowed" : "pointer" };
  const mainBtn: React.CSSProperties = { ...sharedPrimaryBtnStyle, padding: "10px 18px", fontWeight: 600, whiteSpace: "nowrap", opacity: busy ? 0.7 : 1, cursor: busy ? "not-allowed" : "pointer" };
  const banner = (tone: "warn" | "danger", titleText: string, body: React.ReactNode, icon: React.ReactNode = <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} strokeWidth={1.5} />) => (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "12px 14px",
        background: tone === "warn" ? "rgba(245, 158, 11, 0.10)" : "rgba(255, 107, 94, 0.08)",
        border: `1px solid ${tone === "warn" ? "rgba(245, 158, 11, 0.35)" : "rgba(255, 107, 94, 0.35)"}`,
        borderRadius: 12,
        color: tone === "warn" ? "#F59E0B" : "#FF9A8F",
      }}
    >
      {icon}
      <div>
        <p style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{titleText}</p>
        {body && <div style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", lineHeight: 1.45 }}>{body}</div>}
      </div>
    </div>
  );

  // ── Pinned header: where it lives, title, status + priority ───────────────
  const taskHeader = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--color-text-muted)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {project?.name || "Unknown project"} › {stage?.name || "Unknown stage"}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          <StatusBadge status={task.status as never} size="sm" />
          <StatusBadge status={normalizePriority(task.priority)} size="sm" />
          <button
            type="button"
            aria-label="Copy link to this task"
            title="Copy link to this task"
            onClick={() => {
              const firmSeg = window.location.pathname.split("/").filter(Boolean)[0] ?? "";
              const url = `${window.location.origin}/${firmSeg}/tasks?task=${task.id}`;
              navigator.clipboard?.writeText(url).then(
                () => toast("Task link copied", "success"),
                () => toast("Could not copy the link", "error"),
              );
            }}
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, background: "transparent", border: "1px solid var(--color-border)", borderRadius: 8, color: "var(--color-text-muted)", cursor: "pointer" }}
          >
            <Link2 size={14} strokeWidth={1.75} />
          </button>
          {wideViewport && (
            <button
              type="button"
              aria-label={wide ? "Narrow view" : "Wide view"}
              title={wide ? "Narrow view" : "Wide view"}
              onClick={toggleWide}
              style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, background: "transparent", border: "1px solid var(--color-border)", borderRadius: 8, color: "var(--color-text-muted)", cursor: "pointer" }}
            >
              {wide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
        </div>
      </div>
      <input
        id="task-drawer-title"
        type="text"
        aria-label="Task title"
        value={titleEdit}
        onChange={(e) => setTitleEdit(e.target.value)}
        disabled={readonly}
        style={{
          fontSize: 24,
          fontWeight: 500,
          width: "100%",
          border: "1px solid transparent",
          background: "transparent",
          color: "var(--color-text-primary)",
          padding: "4px 8px",
          marginLeft: -8,
          borderRadius: 8,
          fontFamily: "var(--font-display)",
          lineHeight: 1.25,
        }}
        onFocus={(e) => { e.currentTarget.style.background = "var(--color-bg-input)"; e.currentTarget.style.border = "1px solid var(--color-border)"; }}
        onBlur={(e) => {
          e.currentTarget.style.background = "transparent";
          e.currentTarget.style.border = "1px solid transparent";
          handleTitleBlur();
        }}
      />
    </div>
  );

  // ── Facts row: assignee, due date, priority, started ──────────────────────
  const factsRow = (
    <div className="m-stack" style={{ display: "grid", gridTemplateColumns: wide ? "1.4fr 1.2fr 0.8fr 1fr" : "1fr 1fr", gap: 10 }}>
      <div style={{ ...infoCard, gridColumn: wide ? "auto" : "1 / -1" }}>
        <ReassignControl
          currentAssigneeId={pendingAssigneeId ?? task.assigneeId}
          currentAssignee={assignee}
          isAssigneeInactive={isAssigneeInactive}
          teamMembers={teamMembers}
          onReassign={handleReassign}
          disabled={readonly || !isAdminOrLead}
        />
      </div>
      <div style={infoCard}>
        <label htmlFor="task-drawer-due-date" style={infoLabel}>Due date</label>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            id="task-drawer-due-date"
            type="date"
            value={effectiveDate}
            onChange={handleDateChange}
            disabled={readonly}
            style={{ ...infoValue, background: "transparent", border: "none", outline: "none", padding: 0, colorScheme: "dark", minWidth: 0 }}
          />
          {daysOverdue > 0 && (
            <span style={{ fontSize: 12, color: "#FF9A8F", whiteSpace: "nowrap" }} title={`Due ${format(parseISO(task.dueDate!.slice(0, 10)), "dd MMM yyyy")}`}>
              {daysOverdue} {daysOverdue === 1 ? "day" : "days"} overdue
            </span>
          )}
        </div>
        {!isDateWorking.isWorking && (
          <div style={{ fontSize: 11, color: "var(--color-destructive)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span>Non-working day ({isDateWorking.reason})</span>
            {nextWorkingDate && (
              <button
                type="button"
                onClick={() => setPendingDate(nextWorkingDate)}
                style={{ background: "rgba(111, 220, 149, 0.15)", border: "1px solid rgba(111, 220, 149, 0.3)", color: "var(--color-accent)", borderRadius: 4, padding: "1px 6px", cursor: "pointer", fontSize: 10 }}
              >
                Snap to {nextWorkingDate}
              </button>
            )}
          </div>
        )}
      </div>
      <div style={infoCard}>
        <label htmlFor="task-drawer-priority" style={infoLabel}>Priority</label>
        <select
          id="task-drawer-priority"
          value={pendingPriority !== null ? pendingPriority : normalizePriority(task.priority)}
          onChange={handlePriorityChange}
          disabled={readonly || !isAdminOrLead}
          style={{ ...infoValue, background: "transparent", border: "none", outline: "none", padding: 0, appearance: readonly || !isAdminOrLead ? "none" : undefined, cursor: readonly || !isAdminOrLead ? "default" : "pointer" }}
        >
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
        </select>
      </div>
      <div style={infoCard}>
        <span style={infoLabel}>Started</span>
        <span style={infoValue}>{startedAt ? format(new Date(startedAt), "dd MMM, p") : "Not started"}</span>
      </div>
    </div>
  );

  const stepper = task.status === "cancelled" ? null : (
    <div role="list" aria-label="Task progress" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }}>
      {steps.map((label, i) => {
        const filled = stepIndex === 4 || i < stepIndex || (i === 0 && !!task.assigneeId);
        const current = i === stepIndex && stepIndex < 4;
        const suffix = current ? (i === 1 && actionState.key === "rework" ? " · rework" : " · now") : filled ? " ✓" : "";
        return (
          <div role="listitem" key={label} aria-current={current ? "step" : undefined} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
            <div style={{ height: 4, borderRadius: 4, background: filled || current ? "#5B8DEF" : "var(--color-border)" }} />
            <span style={{ fontSize: 12, color: current ? "#8DB2F5" : "var(--color-text-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {label}{suffix}
            </span>
          </div>
        );
      })}
    </div>
  );

  // ── Banners ───────────────────────────────────────────────────────────────
  const banners = (
    <>
      {Boolean((task as Task & { isAtRisk?: boolean }).isAtRisk) &&
        banner("warn", "Task deadline at risk", (task as Task & { riskReason?: string }).riskReason || "This task deadline exceeds milestone or project completion date due to calendar reconciliation.")}
      {hasPendingCR && banner("warn", "Pending change request", "A change request is associated with this task and awaiting approval. Review it in the Change Requests tab.")}
      {isAssigneeInactive && banner(
        "danger",
        "Inactive assignee: reassignment recommended",
        `The assigned team member (${assignee?.name || "Assignee"}) is currently deactivated ${task.assigneeId && project?.inactiveStaffIds?.includes(task.assigneeId) ? "on this project" : "in the firm"}. Reassignment is recommended to ensure task continuation.`
      )}
      {task.status === "cancelled" && banner("danger", "Task cancelled", task.cancellationReason ? `Reason: ${task.cancellationReason}` : null, <Ban size={16} style={{ flexShrink: 0, marginTop: 1 }} />)}
      {task.isBlocked && task.blockedReason && banner("danger", "Blocked", task.blockedReason)}
    </>
  );

  // ── Left column ───────────────────────────────────────────────────────────
  const reviewCard = showReview && (
    <div style={{ ...card, borderColor: "rgba(111, 220, 149, 0.35)" }}>
      <span style={{ ...cardTitleStyle, display: "flex", alignItems: "center", gap: 8 }}>
        <Check size={15} strokeWidth={1.75} color="var(--color-success)" />
        Review this submission
      </span>
      {!!history?.revisions?.length && (
        <div style={{ fontSize: 12, color: "var(--color-text-secondary)", display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ color: "var(--color-text-muted)" }}>Previous feedback</span>
          {history.revisions.map((r) => (
            <div key={r.id}>R{r.revisionNumber}: {r.feedback}</div>
          ))}
        </div>
      )}
      {isOwnSubmission ? (
        <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>You cannot review your own submission. Another reviewer must decide it.</div>
      ) : (
        <>
          <textarea
            value={reviewFeedback}
            onChange={(e) => setReviewFeedback(e.target.value)}
            placeholder="Feedback for the assignee (required to request rework)"
            rows={3}
            aria-label="Review feedback"
            style={{ width: "100%", background: "var(--color-bg-input)", color: "inherit", border: "1px solid var(--color-border)", borderRadius: 10, padding: 10, fontSize: 13, resize: "vertical" }}
          />
          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(async () => { await approveTaskMut.mutateAsync({ taskId: task.id }); setReviewFeedback(""); }, "Task approved", "Failed to approve task", true)}
              style={{ ...mainBtn, flex: 1, justifyContent: "center", background: "var(--color-success)" }}
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy || reviewFeedback.trim() === ""}
              title={reviewFeedback.trim() === "" ? "Enter feedback to request rework" : undefined}
              onClick={() => runAction(async () => { await requestRevisionMut.mutateAsync({ taskId: task.id, remark: reviewFeedback.trim() }); setReviewFeedback(""); }, "Rework requested", "Failed to request rework", true)}
              style={{ ...footerBtn, flex: 1, justifyContent: "center", display: "flex", color: "#FFC38A", borderColor: "rgba(255, 166, 77, 0.45)", opacity: reviewFeedback.trim() === "" ? 0.55 : 1, cursor: reviewFeedback.trim() === "" ? "not-allowed" : "pointer" }}
            >
              Request rework
            </button>
          </div>
        </>
      )}
    </div>
  );

  const releaseCard = canRelease && task.status === "future" && (
    <div style={card}>
      <span style={cardTitleStyle}>Locked task</span>
      <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{describeSequenceBlocker(detail?.sequenceBlocker)}</span>
      {!task.assigneeId ? (
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Assign a team member first. A task can only be released for someone who is responsible for it.</span>
      ) : !confirmRelease ? (
        <>
          <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            Release it to let {assignee?.name || "the assignee"} start it now, ahead of the sequence. They still have to click Start Task.
          </span>
          <button type="button" onClick={() => setConfirmRelease(true)} style={{ ...mainBtn, alignSelf: "flex-start" }}>Release for work</button>
        </>
      ) : (
        <div role="alertdialog" aria-label="Confirm release" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: 12 }}>
            Release <strong>{task.title}</strong>{detail?.sequenceBlocker ? ` ahead of ${detail.sequenceBlocker.tasksAhead} earlier open task${detail.sequenceBlocker.tasksAhead === 1 ? "" : "s"}` : ""}? Only this task becomes available.
            The milestone and every other locked task stay locked, and nothing is started.
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={releaseMut.isPending}
              onClick={async () => {
                try {
                  await releaseMut.mutateAsync({ taskId: task.id });
                  toast(`Task released. ${assignee?.name || "The assignee"} can now start it.`, "success");
                  setConfirmRelease(false);
                } catch (e) {
                  toast(e instanceof Error && e.message ? e.message : "Failed to release task", "error");
                }
              }}
              style={{ ...mainBtn, opacity: releaseMut.isPending ? 0.6 : 1 }}
            >
              {releaseMut.isPending ? "Releasing…" : "Confirm release"}
            </button>
            <button type="button" disabled={releaseMut.isPending} onClick={() => setConfirmRelease(false)} style={smallBtn}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );

  const releasedCard = isAdminOrLead && releasedEarly && ["todo", "in_progress"].includes(task.status) && (
    <div style={card}>
      <span style={cardTitleStyle}>Released early</span>
      <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
        {releasedEarly.byName || "An Admin or Team Lead"} released this task on {format(new Date(releasedEarly.at), "dd MMM yyyy, p")}, ahead of the sequence.
        {task.status === "todo" && taskNeverStarted ? " It has not been started yet." : ""}
      </span>
      {canRelease && task.status === "todo" && taskNeverStarted && (
        <button
          type="button"
          disabled={relockMut.isPending}
          onClick={async () => {
            try {
              await relockMut.mutateAsync({ taskId: task.id });
              toast("Task locked again until it is next in the sequence", "success");
            } catch (e) {
              toast(e instanceof Error && e.message ? e.message : "Failed to lock task", "error");
            }
          }}
          style={{ ...smallBtn, alignSelf: "flex-start" }}
        >
          {relockMut.isPending ? "Locking…" : "Lock again"}
        </button>
      )}
    </div>
  );

  const descChanged = descEdit !== (task.description || "");
  const canEditDesc = !readonly && detailReady;
  const descriptionCard = (
    <div style={card}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <label htmlFor="task-drawer-description" style={{ ...cardTitleStyle, fontSize: 15 }}>Description</label>
        {canEditDesc && !descEditing && !descChanged && (
          <button type="button" onClick={() => setDescEditing(true)} style={smallBtn}>Edit</button>
        )}
      </div>
      {descEditing || descChanged ? (
        <textarea
          id="task-drawer-description"
          autoFocus={descEditing}
          value={descEdit}
          onChange={(e) => setDescEdit(e.target.value)}
          onBlur={handleDescBlur}
          disabled={!canEditDesc}
          placeholder="Add task description…"
          rows={4}
          style={{ width: "100%", background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: 10, padding: 12, fontSize: 14, lineHeight: 1.5, color: "var(--color-text-primary)", resize: "vertical", outline: "none", fontFamily: "var(--font-body)" }}
        />
      ) : (
        <div
          id="task-drawer-description"
          style={{ background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: 10, padding: 12, fontSize: 14, lineHeight: 1.55, color: descEdit ? "var(--color-text-primary)" : "var(--color-text-muted)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {!detailReady ? (detailError ? "Description unavailable - reload to retry" : "Loading description…") : descEdit || "No description yet"}
        </div>
      )}
      {(!readonly || tagList.length > 0) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <label htmlFor="task-drawer-tag-input" style={{ fontSize: 12, color: "var(--color-text-muted)", marginRight: 4 }}>Tags</label>
          {tagList.map((tag) => (
            <span key={tag} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 999, fontSize: 12, color: "var(--color-text-secondary, #CFCAC4)", background: "rgba(255,255,255,0.06)", border: "1px solid var(--color-border)" }}>
              {tag}
              {!readonly && (
                <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => removeTag(tag)} style={{ display: "flex", alignItems: "center", padding: 0, background: "transparent", border: "none", color: "var(--color-text-muted)", cursor: "pointer" }}>
                  <X size={12} strokeWidth={2} />
                </button>
              )}
            </span>
          ))}
          {!readonly && (
            <input
              id="task-drawer-tag-input"
              type="text"
              value={tagInput}
              maxLength={MAX_TAG_LENGTH}
              placeholder={tagList.length === 0 ? "Add a tag, press Enter" : "Add tag"}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  commitTag(tagInput);
                } else if (e.key === "Backspace" && tagInput === "" && tagList.length > 0) {
                  removeTag(tagList[tagList.length - 1]);
                }
              }}
              onBlur={() => { if (tagInput.trim()) commitTag(tagInput); }}
              style={{ flex: 1, minWidth: 110, background: "transparent", border: "none", outline: "none", fontSize: 13, color: "var(--color-text-primary)", padding: "4px 2px" }}
            />
          )}
        </div>
      )}
    </div>
  );

  const subtaskPct = subtaskProgress.total > 0 ? Math.round((subtaskProgress.done / subtaskProgress.total) * 100) : 0;
  const subtasksCard = (
    <div style={card}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ ...cardTitleStyle, fontSize: 15 }}>Subtasks</span>
        {subtaskProgress.total > 0 && (
          <span style={{ fontSize: 12, color: "var(--color-text-secondary)" }}>{subtaskProgress.done} of {subtaskProgress.total} done · {subtaskPct}%</span>
        )}
      </div>
      {subtaskProgress.total > 0 && (
        <div role="progressbar" aria-label="Subtasks done" aria-valuemin={0} aria-valuemax={100} aria-valuenow={subtaskPct} style={{ height: 5, borderRadius: 5, background: "var(--color-border)" }}>
          <div style={{ width: `${subtaskPct}%`, height: "100%", borderRadius: 5, background: "var(--color-success)", transition: "width 200ms ease" }} />
        </div>
      )}
      {!detailReady && subtaskProgress.total > 0 && (
        <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{detailError ? "Subtasks unavailable - reload to retry" : "Loading subtasks…"}</div>
      )}
      {(task.subtasks ?? []).map((st) => {
        const owner = st.assignedToId ? users.find((u) => u.id === st.assignedToId) : undefined;
        return (
          <div
            key={st.id}
            className="task-subtask-row"
            style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: 10 }}
          >
            <input
              type="checkbox"
              aria-label={`Mark "${st.title}" ${st.completed ? "not done" : "done"}`}
              checked={st.completed}
              onChange={() => toggleSubtaskMut.mutateAsync({ subtaskId: st.id, data: {} })}
              disabled={readonly}
              style={{ accentColor: "var(--color-accent)", width: 16, height: 16 }}
            />
            <span style={{ fontSize: 14, textDecoration: st.completed ? "line-through" : "none", color: st.completed ? "var(--color-text-muted)" : "var(--color-text-primary)", flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              {st.title}
            </span>
            {st.completed ? (
              <span style={{ fontSize: 12, color: "var(--color-success)" }}>Done</span>
            ) : owner ? (
              <Avatar name={owner.name} color={owner.avatarColor} initials={owner.avatarInitials} size="sm" />
            ) : null}
            {!readonly && (
              <button
                type="button"
                aria-label={`Delete subtask ${st.title}`}
                onClick={() => handleDeleteSubtask(st.id)}
                className="task-subtask-delete"
                style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--color-text-muted)", display: "flex", padding: 2 }}
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            )}
          </div>
        );
      })}
      {subtaskProgress.total === 0 && detailReady && !isAddingSubtask && (
        <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>No subtasks yet</span>
      )}
      {isAddingSubtask ? (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", border: "1px solid var(--color-border)", borderRadius: 10 }}>
          <input type="checkbox" disabled aria-hidden="true" />
          <input
            autoFocus
            type="text"
            aria-label="New subtask"
            value={newSubtask}
            onChange={(e) => setNewSubtask(e.target.value)}
            onKeyDown={handleSubtaskKeyDown}
            onBlur={() => { setIsAddingSubtask(false); setNewSubtask(""); }}
            placeholder="New subtask… press Enter"
            style={{ flex: 1, background: "transparent", border: "none", fontSize: 14, color: "var(--color-text-primary)", outline: "none", padding: "2px 0" }}
          />
        </div>
      ) : !readonly && detailReady ? (
        <button
          type="button"
          onClick={() => setIsAddingSubtask(true)}
          style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "11px 12px", background: "transparent", border: "1px dashed var(--color-border)", borderRadius: 10, color: "var(--color-text-primary)", fontSize: 13, cursor: "pointer" }}
        >
          <Plus size={14} strokeWidth={1.75} /> Add subtask
        </button>
      ) : null}
    </div>
  );

  // ── Right column ──────────────────────────────────────────────────────────
  const nextCard = !isAssigneeInactive && (
    <div role="status" style={{ ...card, gap: 8 }}>
      <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Next</span>
      <span style={{ fontSize: 14, color: "var(--color-text-primary)", lineHeight: 1.45 }}>
        {actionState.action === "None" ? "Nothing to do. This task is closed." : actionState.action}
        {waitingSecs !== null ? ` · waiting ${formatWaiting(waitingSecs)}` : ""}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <TaskActionIndicator status={task.status} />
        <RevisionChip count={task.revisionCount} />
        {clientRev?.underRevision && <ClientRevisionBadge chip={clientRev.openRevision?.chip} />}
      </div>
      {actionState.key === "in_review" && !isAdminOrLead && (
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
          Submitted. Waiting for an Admin or Team Lead to review. You cannot start new work on this task until it is decided.
        </span>
      )}
      {!isAdminOrLead && readonly && task.status === "future" && task.assigneeId === authUser?.id && (
        <span style={{ fontSize: 12, color: "var(--color-text-muted)", display: "flex", flexDirection: "column", gap: 4 }}>
          <span>Not yet available: this task is locked until the earlier tasks in the project are approved.</span>
          <span>{describeSequenceBlocker(detail?.sequenceBlocker)}</span>
          <span>Being assigned does not start a task. It opens for you once it is next in the sequence, or when your Team Lead releases it.</span>
        </span>
      )}
      {!isAdminOrLead && readonly && releasedEarly && task.status === "todo" && task.assigneeId === authUser?.id && (
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
          Released early by {releasedEarly.byName || "your Team Lead"}. You can start it now, even though earlier tasks are still open.
        </span>
      )}
      {actionState.key === "rework" && latestRev && (
        <div style={{ background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
            Revision {latestRev.revisionNumber} · {latestRev.reviewerName ?? "Reviewer"} · {format(new Date(latestRev.requestedAt), "dd MMM yyyy, p")}
          </span>
          <span style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{latestRev.feedback}</span>
        </div>
      )}
    </div>
  );

  const timeCard = (
    <div
      style={{
        ...card,
        background: running ? "linear-gradient(160deg, #2F7A55 0%, #1F5A3E 100%)" : "linear-gradient(160deg, #24563F 0%, #183D2C 100%)",
        borderColor: "rgba(111, 220, 149, 0.35)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ ...cardTitleStyle, fontSize: 15 }}>Time tracking</span>
        <span style={{ fontSize: 12, color: running ? "#C9F5DA" : "rgba(255,255,255,0.75)", display: "flex", alignItems: "center", gap: 6 }}>
          {running && <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: "50%", background: "#6FDC95" }} />}
          {running ? "Running" : "Not running"}
        </span>
      </div>
      <span aria-label="Active work time" style={{ fontSize: 34, fontWeight: 500, letterSpacing: "0.02em", color: "#FFFFFF", fontVariantNumeric: "tabular-nums" }}>
        {history ? clock(runSecs) : "--:--:--"}
      </span>
      <span style={{ fontSize: 12, color: "rgba(255,255,255,0.75)" }}>
        {history
          ? history.summary.sessionCount > 0
            ? `${history.summary.sessionCount} work ${history.summary.sessionCount === 1 ? "session" : "sessions"}${clientRev && clientRev.clientRevisionCount > 0 ? " · original task only" : ""}`
            : "No work recorded yet"
          : "Loading time…"}
      </span>
      {staffCanStart && (
        <button
          type="button"
          disabled={busy}
          onClick={() => runAction(() => startTaskMut.mutateAsync({ taskId: task.id }), "Task started", "Failed to start task")}
          style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "11px 14px", background: "rgba(0,0,0,0.28)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10, color: "#FFFFFF", fontSize: 13, fontWeight: 600, cursor: busy ? "not-allowed" : "pointer" }}
        >
          <Play size={13} fill="currentColor" /> {hasStarted ? "Resume work on this task" : "Start work on this task"}
        </button>
      )}
    </div>
  );

  const timelineCard = (
    <div style={card}>
      <span style={{ ...cardTitleStyle, fontSize: 15 }}>Timeline</span>
      {!history || history.events.length === 0 ? (
        <span style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{history ? "No activity yet" : "Loading activity…"}</span>
      ) : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          {history.events.map((ev) => {
            const done = ev.toStatus && ["approved", "completed", "done"].includes(ev.toStatus);
            return (
              <li key={ev.id} style={{ display: "flex", gap: 12 }}>
                <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", marginTop: 5, flexShrink: 0, background: done ? "var(--color-success)" : "#5B8DEF" }} />
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <span style={{ fontSize: 13, color: "var(--color-text-primary)", overflowWrap: "anywhere" }}>
                    {ev.userName && <span style={{ fontWeight: 500 }}>{ev.userName} </span>}
                    {ev.description}
                    {ev.fromStatus && ev.toStatus && ev.fromStatus !== ev.toStatus && (
                      <span style={{ color: "var(--color-text-muted)" }}> ({ev.fromStatus.replace(/_/g, " ")} → {ev.toStatus.replace(/_/g, " ")})</span>
                    )}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{format(new Date(ev.at), "dd MMM yyyy, p")}</span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <TaskComments firmId={firmId} taskId={task.id} />
      {history && (
        <details style={{ borderTop: "1px solid var(--color-border)", paddingTop: 10 }}>
          <summary style={{ fontSize: 12, color: "var(--color-text-secondary)", cursor: "pointer" }}>
            Timing details{history.revisions.length ? ` · ${history.revisionCount} ${history.revisionCount === 1 ? "revision" : "revisions"}` : ""}
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 6, fontSize: 12 }}>
              {([
                ["Assigned", history.summary.assignedAt],
                ["Work started", history.summary.firstStartedAt],
                ["Last resumed", history.summary.lastResumedAt],
                ["First submitted", history.firstSubmittedAt],
                ["Last submitted", history.summary.submittedAt],
                ["Approved", history.approvedAt],
                ["Completed", history.summary.completedAt],
              ] as const).map(([label, value]) => (
                <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ color: "var(--color-text-muted)" }}>{label}</span>
                  <span>{value ? format(new Date(value), "dd MMM yyyy, p") : "—"}</span>
                </div>
              ))}
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ color: "var(--color-text-muted)" }}>Active work time</span>
                <span style={{ fontWeight: 600 }}>
                  {history.summary.sessionCount > 0 ? formatDurationSeconds(history.summary.totalSeconds) : "—"}
                  {history.summary.hasOpenSession ? " (running)" : ""}
                </span>
              </div>
            </div>
            {history.sessions.length > 0 && (
              <div style={{ fontSize: 12, color: "var(--color-text-muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                {history.sessions.map((x, i) => (
                  <div key={x.id}>
                    Session {i + 1}: {format(new Date(x.startedAt), "dd MMM, p")} – {x.endedAt ? format(new Date(x.endedAt), "p") : "running"}
                    {x.endedAt && x.durationSeconds !== null ? ` · ${formatDurationSeconds(x.durationSeconds)}` : ""}
                    {x.endReason ? ` · ended: ${x.endReason}` : ""}
                  </div>
                ))}
              </div>
            )}
            {history.revisions.map((r) => (
              <div key={r.id} style={{ border: "1px solid var(--color-border)", borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontWeight: 600 }}>Revision {r.revisionNumber}</span>
                  <span style={{ color: "var(--color-text-muted)" }}>
                    {r.outcome === "pending" ? "In progress" : r.outcome === "approved" ? "Approved" : "Rework requested again"}
                  </span>
                </div>
                <div style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{r.feedback}</div>
                <div style={{ color: "var(--color-text-muted)" }}>
                  Requested by {r.reviewerName ?? "reviewer"} · {format(new Date(r.requestedAt), "dd MMM yyyy, p")}
                  {r.assigneeName ? ` · for ${r.assigneeName}` : ""}
                </div>
                <div style={{ color: "var(--color-text-muted)" }}>
                  Resumed: {r.resumedAt ? format(new Date(r.resumedAt), "dd MMM, p") : "—"} · Resubmitted: {r.resubmittedAt ? format(new Date(r.resubmittedAt), "dd MMM, p") : "—"} · Decided: {r.decidedAt ? `${format(new Date(r.decidedAt), "dd MMM, p")}${r.decidedByName ? ` by ${r.decidedByName}` : ""}` : "—"}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );

  const clientRevisions = (
    <ClientRevisionPanel firmId={firmId} taskId={task.id} taskStatus={task.status} staffOptions={teamMembers.map((u) => ({ id: u.id, name: u.name }))} />
  );

  const leftColumn = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      {reviewCard}
      {releaseCard}
      {releasedCard}
      {descriptionCard}
      {subtasksCard}
      {clientRevisions}
    </div>
  );
  const rightColumn = (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      {nextCard}
      {timeCard}
      {timelineCard}
    </div>
  );

  // ── Footer: manage actions on the left, the main action on the right ──────
  const isAssignFlow = ["active", "todo"].includes(task.status);
  const showSave = !readonly && (hasPendingChanges || (isAdminOrLead && isAssignFlow && !task.assigneeId));
  const saveLabel = isSaving
    ? (isAssignFlow ? "Assigning…" : "Saving…")
    : isAssignFlow
      ? ((pendingAssigneeId ?? task.assigneeId) ? "Save changes" : "Assign task")
      : "Save changes";
  const hasFooter = showDiscardConfirm || canCancel || canArchive || canDelete || showSave || staffCanSubmit;

  const footer = !hasFooter ? undefined : showDiscardConfirm ? (
    <div
      role="alertdialog"
      aria-label="Discard unsaved changes"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setConfirmDiscard(false); } }}
      style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}
    >
      <span style={{ flex: 1, minWidth: 160, fontSize: 13, color: "var(--color-text-primary)" }}>Discard your unsaved changes?</span>
      <button type="button" autoFocus onClick={() => setConfirmDiscard(false)} style={footerBtn}>Keep editing</button>
      <button
        type="button"
        onClick={onClose}
        style={{ ...footerBtn, background: "rgba(255, 107, 94, 0.14)", borderColor: "rgba(255, 107, 94, 0.4)", color: "#FF9A8F" }}
      >
        Discard
      </button>
    </div>
  ) : (
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      {canArchive && (
        <button type="button" onClick={() => setIsArchiveModalOpen(true)} style={footerBtn}>Archive</button>
      )}
      {canCancel && (
        <button type="button" onClick={() => setIsCancelModalOpen(true)} style={{ ...footerBtn, color: "#FF9A8F" }}>Cancel task</button>
      )}
      {canDelete && (
        <div style={{ position: "relative" }}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
            style={{ ...footerBtn, display: "flex", alignItems: "center", gap: 6 }}
          >
            More <ChevronDown size={13} />
          </button>
          {moreOpen && (
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 10 }} onClick={() => setMoreOpen(false)} />
              <div role="menu" style={{ position: "absolute", bottom: "calc(100% + 6px)", left: 0, zIndex: 20, minWidth: 220, background: "var(--color-bg-card)", border: "1px solid var(--color-border)", borderRadius: 10, boxShadow: "var(--shadow-card)", padding: 4 }}>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMoreOpen(false); setIsDeleteModalOpen(true); }}
                  style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "9px 10px", background: "transparent", border: "none", borderRadius: 8, color: "#FF9A8F", fontSize: 13, cursor: "pointer", textAlign: "left" }}
                >
                  <Trash2 size={14} /> Delete task
                  <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--color-text-muted)" }}>unstarted only</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {hasPendingChanges && !readonly && <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Unsaved changes</span>}
        {showSave && (
          <button
            type="button"
            onClick={isAssignFlow ? handleAssignActiveTask : handleApply}
            disabled={isSaving || (!isAssignFlow && !detailReady)}
            style={staffCanSubmit ? footerBtn : mainBtn}
          >
            {saveLabel}
          </button>
        )}
        {staffCanSubmit && (
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction(() => submitReviewMut.mutateAsync({ taskId: task.id }), "Task submitted for review", "Failed to submit task")}
            style={mainBtn}
          >
            Submit for review
          </button>
        )}
      </div>
    </div>
  );

  return (
    <Drawer
      open={!!taskId}
      onClose={requestClose}
      width={wide ? 960 : 520}
      ariaLabel={task.title ? `Task: ${task.title}` : "Task details"}
      header={taskHeader}
      footer={footer}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingBottom: 8 }}>
        {factsRow}
        {stepper}
        {banners}
        {wide ? (
          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
            {leftColumn}
            {rightColumn}
          </div>
        ) : (
          <>
            {reviewCard}
            {nextCard}
            {releaseCard}
            {releasedCard}
            {timeCard}
            {descriptionCard}
            {subtasksCard}
            {clientRevisions}
            {timelineCard}
          </>
        )}
      </div>

      <CancelTaskDialog
        task={task}
        open={isCancelModalOpen}
        onClose={() => setIsCancelModalOpen(false)}
        onSuccess={() => {
          setIsCancelModalOpen(false);
          onClose();
        }}
      />

      <DeleteTaskDialog
        task={task}
        open={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onSuccess={() => {
          setIsDeleteModalOpen(false);
          onClose();
        }}
        onSwitchToCancel={() => {
          setIsDeleteModalOpen(false);
          setIsCancelModalOpen(true);
        }}
        onSwitchToArchive={() => {
          setIsDeleteModalOpen(false);
          setIsArchiveModalOpen(true);
        }}
      />

      <ArchiveTaskDialog
        task={task}
        open={isArchiveModalOpen}
        onClose={() => setIsArchiveModalOpen(false)}
        onSuccess={() => {
          setIsArchiveModalOpen(false);
          onClose();
        }}
      />
    </Drawer>
  );
}
