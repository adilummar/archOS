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
  Plus, X, Calendar, User as UserIcon, Tag, Check,
  AlertTriangle, ChevronDown, UserCheck, Trash2, Ban, Archive, Link2,
} from "lucide-react";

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
        <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>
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
          padding: "6px 10px",
          background: "var(--color-bg-input)",
          border: isAssigneeInactive ? "1px solid rgba(255, 154, 143, 0.4)" : "1px solid var(--color-border)",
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
            <p style={{ margin: 0, fontSize: "13px", color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {current?.name || "Unassigned"}
            </p>
            {isAssigneeInactive && (
              <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "rgba(255, 154, 143, 0.15)", color: "#FF9A8F", border: "1px solid rgba(255, 154, 143, 0.3)" }}>
                Inactive
              </span>
            )}
          </div>
          {current?.designation && (
            <p style={{ margin: 0, fontSize: 10, color: "var(--color-text-muted)" }}>
              {current.designation}
            </p>
          )}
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
  const [tab, setTab] = useState<"details" | "activity">("details");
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

  const primaryBtnStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "8px 18px",
    background: "var(--color-accent)",
    color: "#fff",
    border: "none",
    borderRadius: "var(--radius-sm)",
    fontSize: "13px",
    fontWeight: 600,
    cursor: isSaving ? "not-allowed" : "pointer",
    opacity: isSaving ? 0.7 : 1,
    transition: "opacity 0.2s",
  };

  // Save bar — pinned in the drawer footer so it stays reachable on both tabs. Active tasks can be assigned with no
  // due date and no other edits; a task that already has an assignee needs no confirmation, so the button appears only
  // for an unassigned task or when there are edits to save.
  const showApplyBar = !readonly && (hasPendingChanges || (isAdminOrLead && ["active", "todo"].includes(task.status) && !task.assigneeId));
  const applyBar = showApplyBar ? (
    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12 }}>
      {hasPendingChanges && (
        <span style={{ marginRight: "auto", fontSize: 12, color: "var(--color-text-muted)" }}>Unsaved changes</span>
      )}
      {["active", "todo"].includes(task.status) ? (
        <button type="button" onClick={handleAssignActiveTask} disabled={isSaving} style={primaryBtnStyle}>
          {isSaving ? "Assigning..." : (pendingAssigneeId ?? task.assigneeId) ? "Save Changes" : "Assign Task"}
        </button>
      ) : (
        <button type="button" onClick={handleApply} disabled={isSaving || !detailReady} style={primaryBtnStyle}>
          {isSaving ? "Saving..." : "Apply Changes"}
        </button>
      )}
    </div>
  ) : undefined;

  const activityCount = history?.events.length ?? 0;
  const tabButton = (key: "details" | "activity", label: string, extra?: React.ReactNode) => {
    const selected = tab === key;
    return (
      <button
        type="button"
        role="tab"
        id={`task-drawer-tab-${key}`}
        aria-selected={selected}
        aria-controls="task-drawer-tabpanel"
        tabIndex={selected ? 0 : -1}
        onClick={() => setTab(key)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            const next = key === "details" ? "activity" : "details";
            setTab(next);
            document.getElementById(`task-drawer-tab-${next}`)?.focus();
          }
        }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "10px 4px",
          marginRight: 20,
          background: "transparent",
          border: "none",
          borderBottom: selected ? "2px solid var(--color-accent)" : "2px solid transparent",
          color: selected ? "var(--color-text-primary)" : "var(--color-text-muted)",
          fontSize: 13,
          fontWeight: selected ? 600 : 500,
          cursor: "pointer",
          marginBottom: -1,
        }}
      >
        {label}
        {extra}
      </button>
    );
  };

  // Pinned header: where the task lives, its title, status/overdue, and the tab switch — always visible while scrolling.
  const taskHeader = (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px", color: "var(--color-text-muted)", fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.08em" }}>
        <span>{project?.name || "Unknown Project"}</span>
        <span>&gt;</span>
        <span>{stage?.name || "Unknown Stage"}</span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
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
            style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 24, height: 24, background: "transparent", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", color: "var(--color-text-muted)", cursor: "pointer" }}
          >
            <Link2 size={13} strokeWidth={1.75} />
          </button>
          <StatusBadge status={normalizePriority(task.priority)} size="sm" />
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
          fontSize: "20px",
          fontWeight: 600,
          width: "100%",
          border: "1px solid transparent",
          background: "transparent",
          color: "var(--color-text-primary)",
          padding: "4px 8px",
          marginLeft: "-8px",
          borderRadius: "var(--radius-sm)",
          fontFamily: "var(--font-display)",
          transition: "all 0.2s"
        }}
        onFocus={(e) => { e.currentTarget.style.background = "var(--color-bg-input)"; e.currentTarget.style.border = "1px solid var(--color-border)"; }}
        onBlur={(e) => {
          e.currentTarget.style.background = "transparent";
          e.currentTarget.style.border = "1px solid transparent";
          handleTitleBlur();
        }}
      />
      <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0 10px", flexWrap: "wrap" }}>
        <StatusBadge status={task.status as any} size="sm" />
        {daysOverdue > 0 && (
          <span
            title={`Due ${format(parseISO(task.dueDate!.slice(0, 10)), "dd MMM yyyy")}`}
            style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 600, color: "#FF9A8F", background: "rgba(255, 107, 94, 0.14)", border: "1px solid rgba(255, 107, 94, 0.35)" }}
          >
            <AlertTriangle size={11} strokeWidth={2} aria-hidden="true" />
            Overdue · {daysOverdue} {daysOverdue === 1 ? "day" : "days"}
          </span>
        )}
      </div>
      <div role="tablist" aria-label="Task sections" style={{ display: "flex" }}>
        {tabButton("details", "Details", hasPendingChanges ? (
          <span aria-label="has unsaved changes" title="Unsaved changes" style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--color-accent)" }} />
        ) : undefined)}
        {tabButton("activity", "Activity", activityCount > 0 ? (
          <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{activityCount}</span>
        ) : undefined)}
      </div>
    </div>
  );

  return (
    <Drawer
      open={!!taskId}
      onClose={requestClose}
      width={480}
      ariaLabel={task.title ? `Task: ${task.title}` : "Task details"}
      header={taskHeader}
      footer={showDiscardConfirm ? (
        <div
          role="alertdialog"
          aria-label="Discard unsaved changes"
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setConfirmDiscard(false); } }}
          style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 160, fontSize: 13, color: "var(--color-text-primary)" }}>
            Discard your unsaved changes?
          </span>
          <button
            type="button"
            autoFocus
            onClick={() => setConfirmDiscard(false)}
            style={{ padding: "8px 14px", background: "transparent", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", color: "var(--color-text-primary)", fontSize: 13, cursor: "pointer" }}
          >
            Keep editing
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{ padding: "8px 14px", background: "rgba(255, 107, 94, 0.14)", border: "1px solid rgba(255, 107, 94, 0.4)", borderRadius: "var(--radius-sm)", color: "#FF9A8F", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
          >
            Discard
          </button>
        </div>
      ) : applyBar}
    >
      <div
        role="tabpanel"
        id="task-drawer-tabpanel"
        aria-labelledby={`task-drawer-tab-${tab}`}
        style={{ display: "flex", flexDirection: "column", gap: "24px", margin: "-4px" }}
      >

        {/* ── Details tab ── */}
        {tab === "details" && (<>

        {/* At Risk Banner */}
        {Boolean((task as any)?.isAtRisk) && (
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              padding: "12px 14px",
              background: "rgba(245, 158, 11, 0.12)",
              border: "1px solid rgba(245, 158, 11, 0.35)",
              borderRadius: "var(--radius-md)",
              marginBottom: 12,
            }}
          >
            <AlertTriangle size={16} color="#F59E0B" style={{ flexShrink: 0, marginTop: 1 }} strokeWidth={1.5} />
            <div>
              <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#F59E0B" }}>
                Task Deadline At Risk
              </p>
              <p style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                {(task as any)?.riskReason || "This task deadline exceeds milestone or project completion date due to calendar reconciliation."}
              </p>
            </div>
          </div>
        )}

        {/* Change Request Banner */}
        {hasPendingCR && (
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              padding: "12px 14px",
              background: "var(--color-warning-muted, rgba(245,158,11,0.1))",
              border: "1px solid var(--color-warning)",
              borderRadius: "var(--radius-md)",
            }}
          >
            <AlertTriangle size={16} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: 1 }} strokeWidth={1.5} />
            <div>
              <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "var(--color-warning)" }}>
                Pending Change Request
              </p>
              <p style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                A change request is associated with this task and awaiting approval.
                Review it in the Change Requests tab.
              </p>
            </div>
          </div>
        )}

        {/* Inactive Assignee Warning Banner */}
        {isAssigneeInactive && (
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              padding: "12px 14px",
              background: "rgba(255, 154, 143, 0.12)",
              border: "1px solid rgba(255, 154, 143, 0.4)",
              borderRadius: "var(--radius-md)",
            }}
          >
            <AlertTriangle size={16} color="#FF9A8F" style={{ flexShrink: 0, marginTop: 1 }} strokeWidth={1.5} />
            <div>
              <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#FF9A8F" }}>
                Inactive Assignee — Reassignment Recommended
              </p>
              <p style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                The assigned team member ({assignee?.name || "Assignee"}) is currently deactivated {Boolean(task.assigneeId && project?.inactiveStaffIds?.includes(task.assigneeId)) ? "on this project" : "in the firm"}. Reassignment is recommended to ensure task continuation.
              </p>
            </div>
          </div>
        )}

        {task.status === "cancelled" && (
          <div
            style={{
              padding: "12px",
              background: "rgba(255, 107, 94, 0.08)",
              border: "1px solid rgba(255, 107, 94, 0.25)",
              borderRadius: "8px",
              display: "flex",
              flexDirection: "column",
              gap: "4px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#FF9A8F", fontSize: "12px", fontWeight: 600 }}>
              <Ban size={14} />
              <span>Task Cancelled</span>
            </div>
            {task.cancellationReason && (
              <div style={{ fontSize: "12px", color: "#D4D0CB", lineHeight: 1.4 }}>
                <span style={{ color: "#8A8580" }}>Reason: </span>
                {task.cancellationReason}
              </div>
            )}
          </div>
        )}

        {task.startDate && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: -8 }}>
            <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>
              Started
            </span>
            <div style={{ fontSize: "12px", fontWeight: 500, color: "var(--color-text-primary)" }}>
              {format(new Date(task.startDate), "dd MMM yyyy, p")}
            </div>
          </div>
        )}

        {/* Provenance (read-only): who last assigned the task and when it was created */}
        {(task.assignerId || task.createdAt) && (
          <div style={{ display: "flex", gap: 16, marginTop: task.startDate ? -8 : 0, fontSize: 12 }}>
            {task.assignerId && (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>Assigned by</span>
                <span style={{ color: "var(--color-text-primary)" }}>
                  {users.find((u) => u.id === task.assignerId)?.name ?? (task.assignerId === authUser?.id ? "You" : "Former team member")}
                </span>
              </div>
            )}
            {task.createdAt && !Number.isNaN(new Date(task.createdAt).getTime()) && (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>Created</span>
                <span style={{ color: "var(--color-text-primary)" }}>{format(new Date(task.createdAt), "dd MMM yyyy")}</span>
              </div>
            )}
          </div>
        )}

        {/* Meta Row — Assignee + Due Date + Priority */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Assignee with Reassign */}
          <ReassignControl
            currentAssigneeId={pendingAssigneeId ?? task.assigneeId}
            currentAssignee={assignee}
            isAssigneeInactive={isAssigneeInactive}
            teamMembers={teamMembers}
            onReassign={handleReassign}
            disabled={readonly || !isAdminOrLead}
          />

          <div style={{ display: "flex", gap: 16 }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
              <label
                htmlFor="task-drawer-due-date"
                style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}
              >
                Due Date
              </label>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  background: "var(--color-bg-input)",
                  border: !isDateWorking.isWorking ? "1px solid var(--color-destructive)" : "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                  padding: "4px 8px",
                }}
              >
                <Calendar size={14} color="var(--color-text-muted)" strokeWidth={1.5} />
                <input
                  id="task-drawer-due-date"
                  type="date"
                  value={pendingDate !== null ? pendingDate : (task.dueDate ? task.dueDate.split('T')[0] : '')}
                  onChange={handleDateChange}
                  disabled={readonly}
                  style={{
                    background: "transparent",
                    border: "none",
                    fontSize: "13px",
                    color: "var(--color-text-primary)",
                    outline: "none"
                  }}
                />
              </div>
              {!isDateWorking.isWorking && (
                <div
                  style={{
                    fontSize: "11px",
                    color: "var(--color-destructive)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: 2,
                  }}
                >
                  <span>⚠️ Non-working day ({isDateWorking.reason})</span>
                  {nextWorkingDate && (
                    <button
                      type="button"
                      onClick={() => setPendingDate(nextWorkingDate)}
                      style={{
                        background: "rgba(111, 220, 149, 0.15)",
                        border: "1px solid rgba(111, 220, 149, 0.3)",
                        color: "var(--color-accent)",
                        borderRadius: "4px",
                        padding: "1px 6px",
                        cursor: "pointer",
                        fontSize: "10px",
                      }}
                    >
                      Snap to {nextWorkingDate}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
              <label
                htmlFor="task-drawer-priority"
                style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}
              >
                Priority
              </label>
              <select
                id="task-drawer-priority"
                value={pendingPriority !== null ? pendingPriority : normalizePriority(task.priority)}
                onChange={handlePriorityChange}
                disabled={readonly || !isAdminOrLead}
                style={{
                  background: "var(--color-bg-input)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                  padding: "4px 8px",
                  fontSize: "13px",
                  color: "var(--color-text-primary)",
                  outline: "none"
                }}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>
        </div>

        <div style={{ borderTop: "1px solid var(--color-border)" }} />

        {/* Description */}
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <label
            htmlFor="task-drawer-description"
            style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}
          >
            Description
          </label>
          <textarea
            id="task-drawer-description"
            value={descEdit}
            onChange={(e) => setDescEdit(e.target.value)}
            onBlur={handleDescBlur}
            disabled={readonly || !detailReady}
            placeholder={detailReady ? "Add task description…" : detailError ? "Description unavailable - reload to retry" : "Loading description…"}
            rows={4}
            style={{
              width: "100%",
              background: "var(--color-bg-input)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius-sm)",
              padding: "12px",
              fontSize: "14px",
              lineHeight: 1.5,
              color: "var(--color-text-primary)",
              resize: "vertical",
              outline: "none",
              fontFamily: "var(--font-body)"
            }}
          />
        </div>

        {/* Tags */}
        {(!readonly || tagList.length > 0) && (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <label
              htmlFor="task-drawer-tag-input"
              style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}
            >
              Tags
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              {tagList.map((tag) => (
                <span
                  key={tag}
                  style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 8px", borderRadius: 999, fontSize: 12, color: "var(--color-text-secondary, #CFCAC4)", background: "rgba(255,255,255,0.06)", border: "1px solid var(--color-border)" }}
                >
                  {tag}
                  {!readonly && (
                    <button
                      type="button"
                      aria-label={`Remove tag ${tag}`}
                      onClick={() => removeTag(tag)}
                      style={{ display: "flex", alignItems: "center", padding: 0, background: "transparent", border: "none", color: "var(--color-text-muted)", cursor: "pointer" }}
                    >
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
          </div>
        )}

        <div style={{ borderTop: "1px solid var(--color-border)" }} />

        {/* Subtasks */}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>
              Subtasks
              {subtaskProgress.total > 0 && (
                <span style={{ marginLeft: 6, color: "var(--color-text-muted)", fontWeight: 400 }}>
                  ({subtaskProgress.done}/{subtaskProgress.total})
                </span>
              )}
            </span>
            {!readonly && detailReady && (
              <button
                onClick={() => setIsAddingSubtask(true)}
                style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--color-text-muted)" }}
              >
                <Plus size={14} strokeWidth={1.5} />
              </button>
            )}
          </div>

          {!detailReady && subtaskProgress.total > 0 && (
            <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{detailError ? "Subtasks unavailable - reload to retry" : "Loading subtasks…"}</div>
          )}

          {(task.subtasks ?? []).map((st) => (
            <div
              key={st.id}
              className="group"
              style={{ display: "flex", alignItems: "center", gap: "12px", padding: "4px 0", position: "relative" }}
              onMouseEnter={(e) => {
                const btn = e.currentTarget.querySelector('button');
                if (btn) btn.style.opacity = '1';
              }}
              onMouseLeave={(e) => {
                const btn = e.currentTarget.querySelector('button');
                if (btn) btn.style.opacity = '0';
              }}
            >
              <input
                type="checkbox"
                checked={st.completed}
                onChange={() => toggleSubtaskMut.mutateAsync({ subtaskId: st.id, data: {} })}
                disabled={readonly}
                style={{ accentColor: "var(--color-accent)" }}
              />
              <span style={{ fontSize: "14px", textDecoration: st.completed ? "line-through" : "none", color: st.completed ? "var(--color-text-muted)" : "inherit", flex: 1 }}>
                {st.title}
              </span>
              {!readonly && (
                <button
                  onClick={() => handleDeleteSubtask(st.id)}
                  style={{
                    marginLeft: "auto",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--color-text-muted)",
                    opacity: 0,
                    transition: "opacity 0.2s"
                  }}
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              )}
            </div>
          ))}

          {isAddingSubtask && (
            <div style={{ display: "flex", alignItems: "center", gap: "12px", padding: "4px 0" }}>
              <input type="checkbox" disabled />
              <input
                autoFocus
                type="text"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={handleSubtaskKeyDown}
                onBlur={() => { setIsAddingSubtask(false); setNewSubtask(""); }}
                placeholder="New subtask..."
                style={{
                  flex: 1,
                  background: "transparent",
                  border: "none",
                  borderBottom: "1px solid var(--color-border)",
                  fontSize: "14px",
                  color: "var(--color-text-primary)",
                  outline: "none",
                  padding: "2px 0"
                }}
              />
            </div>
          )}
        </div>

        {/* Blocked reason */}
        {task.isBlocked && task.blockedReason && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: "10px 12px",
                background: "var(--color-destructive-muted, rgba(239,68,68,0.08))",
                border: "1px solid var(--color-destructive)",
                borderRadius: "var(--radius-sm)",
              }}
            >
              <AlertTriangle size={14} color="var(--color-destructive)" strokeWidth={1.5} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <p style={{ margin: 0, fontSize: "12px", fontWeight: 600, color: "var(--color-destructive)" }}>Blocked</p>
                <p style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                  {task.blockedReason}
                </p>
              </div>
            </div>
          </>
        )}

        {/* Status + who acts next (derived from the persisted status; never colour alone) */}
        {!isAssigneeInactive && (() => {
          const st = getTaskActionState(task.status);
          const latestRev = history?.revisions?.length ? history.revisions[history.revisions.length - 1] : null;
          const waitingSecs = history && history.lastSubmittedAt && st.key === "in_review"
            ? Math.max(0, Math.round((new Date(history.serverNow).getTime() - new Date(history.lastSubmittedAt).getTime()) / 1000))
            : null;
          return (
            <>
              <div style={{ borderTop: "1px solid var(--color-border)" }} />
              <div role="status" style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <TaskActionIndicator status={task.status} />
                  <RevisionChip count={task.revisionCount} />
                  {clientRev?.underRevision && <ClientRevisionBadge chip={clientRev.openRevision?.chip} />}
                </div>
                <div style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
                  Next: {st.action}
                  {waitingSecs !== null ? ` · waiting for review ${formatWaiting(waitingSecs)}` : ""}
                </div>
                {st.key === "in_review" && !isAdminOrLead && (
                  <div style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                    Submitted. Waiting for an Admin or Team Lead to review. You cannot start new work on this task until it is decided.
                  </div>
                )}
                {st.key === "rework" && latestRev && (
                  <div style={{ background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", padding: "12px", display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                      Revision {latestRev.revisionNumber} · {latestRev.reviewerName ?? "Reviewer"} · {format(new Date(latestRev.requestedAt), "dd MMM yyyy, p")}
                    </span>
                    <span style={{ fontSize: "13px", whiteSpace: "pre-wrap" }}>{latestRev.feedback}</span>
                  </div>
                )}
              </div>
            </>
          );
        })()}

        {/* Controlled release (Admin / this project's Team Lead): lets the assignee start ONE locked task early */}
        {canRelease && task.status === "future" && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: 8, background: "var(--color-bg-input)", padding: 16, borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)" }}>
              <span style={{ fontSize: 12, fontWeight: 500 }}>Locked task</span>
              <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{describeSequenceBlocker(detail?.sequenceBlocker)}</span>
              {!task.assigneeId ? (
                <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                  Assign a team member first. A task can only be released for someone who is responsible for it.
                </span>
              ) : !confirmRelease ? (
                <>
                  <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                    Release it to let {assignee?.name || "the assignee"} start it now, ahead of the sequence. They still have to click Start Task.
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmRelease(true)}
                    style={{ alignSelf: "flex-start", background: "var(--color-accent)", color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "7px 14px", fontSize: 13, fontWeight: 500, cursor: "pointer" }}
                  >
                    Release for work
                  </button>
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
                        } catch (e: any) {
                          toast(e.message || "Failed to release task", "error");
                        }
                      }}
                      style={{ background: "var(--color-accent)", color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "7px 14px", fontSize: 13, fontWeight: 500, cursor: releaseMut.isPending ? "not-allowed" : "pointer", opacity: releaseMut.isPending ? 0.6 : 1 }}
                    >
                      {releaseMut.isPending ? "Releasing…" : "Confirm release"}
                    </button>
                    <button
                      type="button"
                      disabled={releaseMut.isPending}
                      onClick={() => setConfirmRelease(false)}
                      style={{ background: "transparent", color: "var(--color-text-secondary)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", padding: "7px 14px", fontSize: 13, cursor: "pointer" }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* Released early: visible to Admin / Team Lead, with Lock again until work has started */}
        {isAdminOrLead && releasedEarly && ["todo", "in_progress"].includes(task.status) && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: 8, background: "var(--color-bg-input)", padding: 16, borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)" }}>
              <span style={{ fontSize: 12, fontWeight: 500 }}>Released early</span>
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
                    } catch (e: any) {
                      toast(e.message || "Failed to lock task", "error");
                    }
                  }}
                  style={{ alignSelf: "flex-start", background: "transparent", color: "var(--color-text-secondary)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", padding: "7px 14px", fontSize: 13, cursor: relockMut.isPending ? "not-allowed" : "pointer" }}
                >
                  {relockMut.isPending ? "Locking…" : "Lock again"}
                </button>
              )}
            </div>
          </>
        )}

        {/* Staff Actions */}
        {!isAdminOrLead && readonly && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "var(--color-bg-input)", padding: "16px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)" }}>
              {task.status === "future" && task.assigneeId === authUser?.id && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "12px", color: "var(--color-text-muted)" }}>
                  <span>Not yet available: this task is locked until the earlier tasks in the project are approved.</span>
                  <span>{describeSequenceBlocker(detail?.sequenceBlocker)}</span>
                  <span>Being assigned does not start a task. It opens for you once it is next in the sequence, or when your Team Lead releases it.</span>
                </div>
              )}
              {releasedEarly && task.status === "todo" && task.assigneeId === authUser?.id && (
                <div style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                  Released early by {releasedEarly.byName || "your Team Lead"}. You can start it now, even though earlier tasks are still open.
                </div>
              )}
              {/* Explicit start: an auto-assigned template task is 'active' (not started) until the assignee clicks this. */}
              {(['active', 'todo', 'assigned', 'revision_requested'].includes(task.status) ||
                (task.status === 'in_progress' && history?.summary.hasOpenSession === false)) && task.assigneeId === authUser?.id && (
                <button
                  onClick={async () => {
                    try {
                      await startTaskMut.mutateAsync({ taskId: task.id });
                                            toast("Task started", "success");
                      // Do NOT close drawer so they can see "In Progress" and "Give for Review"
                    } catch (e: any) {
                      toast(e.message || "Failed to start task", "error");
                    }
                  }}
                  style={{ width: "100%", background: "var(--color-accent)", color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "8px 16px", fontSize: "13px", fontWeight: 500, cursor: "pointer" }}
                >
                  {(task as Task & { startedAt?: string }).startedAt || (history?.summary.sessionCount ?? 0) > 0 ? "Resume Work" : "Start Task"}
                </button>
              )}
              {task.status === "in_progress" && (
                <button
                  onClick={async () => {
                    try {
                      const updated = await submitReviewMut.mutateAsync({ taskId: task.id });
                                            toast("Task submitted for review", "success");
                      // Do NOT close drawer so they see it's submitted
                    } catch (e: any) {
                      toast(e.message || "Failed to submit task", "error");
                    }
                  }}
                  style={{ width: "100%", background: "var(--color-success)", color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "8px 16px", fontSize: "13px", fontWeight: 500, cursor: "pointer" }}
                >
                  Give for Review
                </button>
              )}
            </div>
          </>
        )}

        {/* Approval section: reviewer decision with required feedback for rework */}
        {isAdminOrLead && ['review', 'submitted_for_review'].includes(task.status) && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "var(--color-bg-input)", padding: "16px", borderRadius: "var(--radius-md)", border: "1px solid var(--color-border)" }}>
              <span style={{ fontSize: "12px", fontWeight: 500, display: "flex", alignItems: "center", gap: "8px" }}>
                <Check size={14} strokeWidth={1.5} color="var(--color-success)" />
                Reviewer action required
              </span>
              {!!history?.revisions?.length && (
                <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ color: "var(--color-text-muted)" }}>Previous feedback</span>
                  {history.revisions.map((r) => (
                    <div key={r.id}>R{r.revisionNumber}: {r.feedback}</div>
                  ))}
                </div>
              )}
              {isOwnSubmission ? (
                <div style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>
                  You cannot review your own submission. Another reviewer must decide it.
                </div>
              ) : (
                <>
                  <textarea
                    value={reviewFeedback}
                    onChange={(e) => setReviewFeedback(e.target.value)}
                    placeholder="Feedback for the assignee (required to request rework)"
                    rows={3}
                    aria-label="Review feedback"
                    style={{ width: "100%", background: "var(--color-bg-surface, transparent)", color: "inherit", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", padding: "8px", fontSize: "13px", resize: "vertical" }}
                  />
                  <div style={{ display: "flex", gap: "12px" }}>
                    <button
                      disabled={isSaving}
                      onClick={async () => {
                        setIsSaving(true);
                        try {
                          await approveTaskMut.mutateAsync({ taskId: task.id });
                          toast("Task approved", "success");
                          setReviewFeedback("");
                          onClose();
                        } catch (e) {
                          toast(e instanceof Error && e.message ? e.message : "Failed to approve task", "error");
                        } finally {
                          setIsSaving(false);
                        }
                      }}
                      style={{ flex: 1, background: "var(--color-success)", color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "8px 16px", fontSize: "13px", fontWeight: 500, cursor: "pointer" }}
                    >
                      Approve
                    </button>
                    <button
                      disabled={isSaving || reviewFeedback.trim() === ""}
                      title={reviewFeedback.trim() === "" ? "Enter feedback to request rework" : undefined}
                      onClick={async () => {
                        setIsSaving(true);
                        try {
                          await requestRevisionMut.mutateAsync({ taskId: task.id, remark: reviewFeedback.trim() });
                          toast("Rework requested", "success");
                          setReviewFeedback("");
                          onClose();
                        } catch (e) {
                          toast(e instanceof Error && e.message ? e.message : "Failed to request rework", "error");
                        } finally {
                          setIsSaving(false);
                        }
                      }}
                      style={{ flex: 1, background: "var(--color-warning)", color: "white", border: "none", borderRadius: "var(--radius-sm)", padding: "8px 16px", fontSize: "13px", fontWeight: 500, cursor: reviewFeedback.trim() === "" ? "not-allowed" : "pointer", opacity: reviewFeedback.trim() === "" ? 0.6 : 1 }}
                    >
                      Request Rework
                    </button>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        </>)}

        {/* ── Activity tab ── */}
        {tab === "activity" && (<>

        {/* Revision history: every rework cycle, never overwritten */}
        {!!history?.revisions?.length && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>
                Revision history · {history.revisionCount} {history.revisionCount === 1 ? "revision" : "revisions"}
              </span>
              {history.revisions.map((r) => (
                <div key={r.id} style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4, fontSize: "12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontWeight: 600 }}>Revision {r.revisionNumber}</span>
                    <span style={{ color: "var(--color-text-muted)" }}>
                      {r.outcome === "pending" ? "In progress" : r.outcome === "approved" ? "Approved" : "Rework requested again"}
                    </span>
                  </div>
                  <div style={{ whiteSpace: "pre-wrap", fontSize: "13px" }}>{r.feedback}</div>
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
          </>
        )}

        {/* Post-completion client revisions (separate from the rework history above; the task stays completed) */}
        <ClientRevisionPanel
          firmId={firmId}
          taskId={task.id}
          taskStatus={task.status}
          staffOptions={teamMembers.map((u) => ({ id: u.id, name: u.name }))}
        />

        <div style={{ borderTop: "1px solid var(--color-border)" }} />

        {/* Timing + server-side history */}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>
            Timing{clientRev && clientRev.clientRevisionCount > 0 ? " · original task (revision time is shown under Client revisions)" : ""}
          </span>
          {history ? (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 16px", fontSize: "12px" }}>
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
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ color: "var(--color-text-muted)" }}>Work sessions</span>
                <span>{history.summary.sessionCount}</span>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: "13px", color: "var(--color-text-muted)" }}>Loading timing…</div>
          )}
        </div>

        <div style={{ borderTop: "1px solid var(--color-border)" }} />

        {/* Activity history (server-side, chronological) */}
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <span style={{ fontSize: "10px", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)" }}>
            Activity
          </span>
          <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            {!history || history.events.length === 0 ? (
              <div style={{ fontSize: "13px", color: "var(--color-text-muted)" }}>No recent activity</div>
            ) : (
              history.events.map((ev) => (
                <div key={ev.id} style={{ display: "flex", gap: "12px" }}>
                  <Avatar name={ev.userName || "System"} size="sm" />
                  <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                    <div style={{ fontSize: "13px" }}>
                      {ev.userName && <span style={{ fontWeight: 500 }}>{ev.userName} </span>}
                      {ev.description}
                      {ev.fromStatus && ev.toStatus && ev.fromStatus !== ev.toStatus && (
                        <span style={{ color: "var(--color-text-muted)" }}> ({ev.fromStatus.replace(/_/g, " ")} → {ev.toStatus.replace(/_/g, " ")})</span>
                      )}
                    </div>
                    <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                      {format(new Date(ev.at), "dd MMM yyyy, p")}
                    </span>
                  </div>
                </div>
              ))
            )}
            {history && history.sessions.length > 0 && (
              <div style={{ fontSize: "12px", color: "var(--color-text-muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                {history.sessions.map((x, i) => (
                  <div key={x.id}>
                    Session {i + 1}: {format(new Date(x.startedAt), "dd MMM, p")} – {x.endedAt ? format(new Date(x.endedAt), "p") : "running"}
                    {x.endedAt && x.durationSeconds !== null ? ` · ${formatDurationSeconds(x.durationSeconds)}` : ""}
                    {x.endReason ? ` · ended: ${x.endReason}` : ""}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        </>)}

        {/* Danger Zone: Cancel, Archive, Delete (Details tab) */}
        {tab === "details" && isAdminOrLead && !readonly && (
          <>
            <div style={{ borderTop: "1px solid var(--color-border)" }} />
            <div
              style={{
                borderRadius: "8px",
                border: "1px solid rgba(255, 107, 94, 0.22)",
                background: "rgba(255, 107, 94, 0.03)",
                padding: "16px",
                display: "flex",
                flexDirection: "column",
                gap: "14px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <AlertTriangle size={15} color="#FF9A8F" />
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: "#FF9A8F",
                  }}
                >
                  Danger Zone
                </span>
              </div>
              <p style={{ fontSize: "12px", color: "#8A8580", margin: 0, lineHeight: 1.5 }}>
                Careful: These actions alter task execution status or permanently remove records.
              </p>

              {/* Cancel Task */}
              {task.status !== "cancelled" && !["completed", "approved", "done"].includes(task.status) && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingTop: "12px",
                    borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                    gap: "12px",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 500, color: "#F3F1EE" }}>
                      Cancel Task
                    </div>
                    <div style={{ fontSize: "11px", color: "#8A8580", marginTop: "2px" }}>
                      Halt active timer and remove from active execution while preserving history.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsCancelModalOpen(true)}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "6px",
                      background: "rgba(255, 166, 77, 0.15)",
                      border: "1px solid rgba(255, 166, 77, 0.35)",
                      color: "#FFC38A",
                      fontSize: "12px",
                      fontWeight: 500,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      flexShrink: 0,
                    }}
                  >
                    <Ban size={13} />
                    <span>Cancel Task</span>
                  </button>
                </div>
              )}

              {/* Archive Task */}
              {!task.isArchived && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingTop: "12px",
                    borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                    gap: "12px",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 500, color: "#F3F1EE" }}>
                      Archive Task
                    </div>
                    <div style={{ fontSize: "11px", color: "#8A8580", marginTop: "2px" }}>
                      Hide from active views without losing time logs or audit history.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsArchiveModalOpen(true)}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "6px",
                      background: "rgba(255, 255, 255, 0.08)",
                      border: "1px solid rgba(255, 255, 255, 0.2)",
                      color: "#CFCAC4",
                      fontSize: "12px",
                      fontWeight: 500,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      flexShrink: 0,
                    }}
                  >
                    <Archive size={13} />
                    <span>Archive Task</span>
                  </button>
                </div>
              )}

              {/* Delete Task (only unassigned & no history) */}
              {!task.assigneeId && ["future", "todo", "active"].includes(task.status) && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingTop: "12px",
                    borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                    gap: "12px",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 500, color: "#FF9A8F" }}>
                      Delete Task
                    </div>
                    <div style={{ fontSize: "11px", color: "#8A8580", marginTop: "2px" }}>
                      Permanently remove unstarted task and its subtasks.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsDeleteModalOpen(true)}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "6px",
                      background: "rgba(255, 107, 94, 0.15)",
                      border: "1px solid rgba(255, 107, 94, 0.35)",
                      color: "#FF9A8F",
                      fontSize: "12px",
                      fontWeight: 500,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      flexShrink: 0,
                    }}
                  >
                    <Trash2 size={13} />
                    <span>Delete Task</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}

      </div>

      {/* Confirmation Dialogs */}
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




