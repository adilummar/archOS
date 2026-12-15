"use client";

import { isReadOnlyProject } from "@/lib/project-usage";
import React, { useState, useMemo } from "react";
import { format, parseISO, isBefore, differenceInDays } from "date-fns";
import { Plus, ChevronDown, ChevronRight, Check, RotateCcw, UserMinus, AlertTriangle } from "lucide-react";
import { findUnassignedCurrentTask } from "@/lib/task-sequence";
import { useUpdateTask, useProjectTasks, useBulkAssignTasks } from "@/hooks/useTasks";
import { useTaskWorkTimes, formatWorkSeconds } from "@/hooks/useProjects";
import { useStaff } from "@/hooks/useStaff";
import { useProjectMemberMutations } from "@/hooks/useProjects";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { TaskDrawer } from "@/components/drawers/TaskDrawer";
import { TaskActionMenu } from "@/components/tasks/TaskActionMenu";
import { CancelTaskDialog } from "@/components/tasks/CancelTaskDialog";
import { AssignTaskDialog } from "@/components/tasks/AssignTaskDialog";
import { DeleteTaskDialog } from "@/components/tasks/DeleteTaskDialog";
import { ArchiveTaskDialog } from "@/components/tasks/ArchiveTaskDialog";
import { ClientRevisionTaskBadge } from "@/components/tasks/TaskActionIndicator";
import { isTaskCompleted } from "@/lib/task-utils";
import { isOverviewInProgress } from "@/lib/task-overview";
import type { Project, Task } from "@/lib/store/types";

type FilterType = "all" | "mine" | "priority" | "overdue" | "done";

interface TasksTabProps {
  project: Project;
  tasks?: Task[];
  onNewTask?: (stageId?: string) => void;
  onNewStage?: () => void;
}

export function TasksTab({ project, tasks: propTasks, onNewTask, onNewStage }: TasksTabProps) {
  const users = useFirmStore((s) => s.users);
  const user = useAuthStore((s) => s.user);
  
  // Direct project tasks query if neither propTasks nor project.tasks are supplied
  const shouldFetchProjectTasks = !propTasks && (!project.tasks || project.tasks.length === 0);
  const { data: fetchedProjectTasks = [] } = useProjectTasks(project.firmId, project.id, {
    enabled: shouldFetchProjectTasks,
  });

  const updateTaskMutation = useUpdateTask(project.firmId, user?.id || "");
  const { deactivateMember, reactivateMember } = useProjectMemberMutations(project.firmId, project.id);

  const [activeFilter, setActiveFilter] = useState<FilterType>("all");
  // Tracked work time per task (Admin / Accounts / Team Lead only).
  const canSeeTaskTime = user?.role === "admin" || user?.role === "accounts" || user?.role === "team_lead";
  const { data: taskTimes } = useTaskWorkTimes(project.firmId, project.id, canSeeTaskTime);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showInactiveMembers, setShowInactiveMembers] = useState(false);
  const [taskToAssign, setTaskToAssign] = useState<Task | null>(null);
  const [taskToCancel, setTaskToCancel] = useState<Task | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<Task | null>(null);
  const [taskToArchive, setTaskToArchive] = useState<Task | null>(null);

  const canManageMembers = user?.role === "admin" || user?.id === project.teamLeadId;
  // Staff cannot create tasks (server enforces 403): no "Add Task" button and no "Add task to <stage>" row for them.
  const readOnly = isReadOnlyProject(project.status);
  const canCreateTask = !readOnly && (user?.role === "admin" || user?.role === "team_lead");

  // ── Bulk assignment (opt-in): select tasks across any milestones and assign them to one team member ──
  const canBulkAssign = canManageMembers && !readOnly;
  const { data: staffUsers = [] } = useStaff(project.firmId);
  const bulkAssignMut = useBulkAssignTasks(project.firmId, project.id);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAssigneeId, setBulkAssigneeId] = useState("");
  const isSelectable = (t: Task) => !t.isArchived && !["completed", "done", "approved", "cancelled"].includes(t.status);
  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()); setBulkAssigneeId(""); };
  const eligibleStaff = (staffUsers.length > 0 ? staffUsers : users).filter(
    (u) =>
      u.role === "staff" &&
      u.status === "active" &&
      (project.staffIds || []).includes(u.id) &&
      !(project.inactiveStaffIds || []).includes(u.id)
  );
  const handleBulkAssign = async () => {
    if (selectedIds.size === 0 || !bulkAssigneeId) return;
    try {
      const res = await bulkAssignMut.mutateAsync({ taskIds: Array.from(selectedIds), assigneeId: bulkAssigneeId });
      toast(`${res.assigned} task${res.assigned === 1 ? "" : "s"} assigned${res.unchanged ? ` (${res.unchanged} already had this assignee)` : ""}`, "success");
      exitSelectMode();
    } catch (err) {
      toast((err as Error).message || "Failed to assign tasks", "error");
    }
  };

  const handleDeactivateMember = async (userId: string, name: string) => {
    if (!confirm(`Are you sure you want to deactivate ${name} from this project?`)) return;
    try {
      await deactivateMember.mutateAsync(userId);
      toast(`${name} deactivated from project`, "success");
    } catch (err: any) {
      toast(err.message || "Failed to deactivate member", "error");
    }
  };

  const handleReactivateMember = async (userId: string, name: string) => {
    try {
      await reactivateMember.mutateAsync(userId);
      toast(`${name} reactivated on project`, "success");
    } catch (err: any) {
      toast(err.message || "Failed to reactivate member", "error");
    }
  };

  // Authoritative task list for this project, matching the Scope of Work in DescriptionTab
  const projectTasks = useMemo(() => {
    const rawTasks = propTasks ?? (project.tasks && project.tasks.length > 0 ? project.tasks : undefined) ?? fetchedProjectTasks;
    return (rawTasks || [])
      .filter((t): t is Task => {
        if (!t || t.isArchived) return false;
        if (project && t.projectId && t.projectId !== project.id) return false;
        return true;
      })
      .sort((a, b) => {
        const orderDiff = (a.order ?? 0) - (b.order ?? 0);
        if (orderDiff !== 0) return orderDiff;
        return (a.createdAt || "").localeCompare(b.createdAt || "");
      });
  }, [propTasks, project.tasks, fetchedProjectTasks, project.id]);

  const stages = project.stages || [];

  // Admin / Team Lead hint: the project's current task (first open task in the sequence) has nobody assigned, so the
  // whole project is waiting. With more than one team member nothing is auto-assigned, and staff only see locked
  // tasks. Read-only: it never assigns, starts or activates anything.
  const unassignedCurrentTask = useMemo(() => {
    if (!canManageMembers || isReadOnlyProject(project.status)) return null;
    const found = findUnassignedCurrentTask(
      stages.map((s) => ({ id: s.id, name: s.name, order: s.order })),
      projectTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        order: (t as Task & { order?: number }).order ?? 0,
        stageId: t.stageId ?? "",
        isArchived: t.isArchived,
        assigneeId: t.assigneeId ?? null,
      }))
    );
    return found ? projectTasks.find((t) => t.id === found.id) ?? null : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageMembers, project.status, stages, projectTasks]);

  const currentStageIndex = stages.findIndex((s) => s.id === project.currentStageId);
  const activeStageIndex = currentStageIndex >= 0 ? currentStageIndex : 0;
  const currentStage = stages[activeStageIndex];

  // Accordion state for milestones (default open: current stage)
  const [openStages, setOpenStages] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    stages.forEach((s, idx) => {
      initial[s.id] = idx === activeStageIndex; // open current stage by default
    });
    return initial;
  });

  const toggleStageOpen = (stageId: string) => {
    setOpenStages((prev) => {
      const isCurrentlyOpen = prev[stageId] !== undefined ? prev[stageId] : (stageId === (stages[activeStageIndex]?.id));
      return {
        ...prev,
        [stageId]: !isCurrentlyOpen,
      };
    });
  };

  // Top KPI metrics
  const totalStages = stages.length;
  const completedStages = stages.filter((s) => s.status === "completed").length;
  const totalTasksCount = projectTasks.length;
  const doneTasks = projectTasks.filter((t) => isTaskCompleted(t.status));
  const cancelledTasks = projectTasks.filter((t) => t.status === "cancelled");
  const openTasks = projectTasks.filter((t) => !isTaskCompleted(t.status) && t.status !== "cancelled");
  
  const priorityTasks = projectTasks.filter(
    (t) => (t.priority === "high" || (t as any).priority === "urgent" || (t as any).priority === "High") &&
      !isTaskCompleted(t.status) &&
      t.status !== "cancelled"
  );

  const now = new Date();
  const overdueTasks = useMemo(() => {
    return projectTasks.filter((t) => {
      if (isTaskCompleted(t.status) || t.status === "cancelled") return false;
      if (!t.dueDate) return false;
      try {
        return isBefore(parseISO(t.dueDate), now);
      } catch {
        return false;
      }
    });
  }, [projectTasks, now]);

  const milestoneProgressPct = totalStages > 0
    ? Math.round((completedStages / totalStages) * 100)
    : 0;

  // Pending approvals
  const pendingApprovalsCount = useMemo(() => {
    const stageApprovals = stages.filter(
      (s) => s.isClientApprovalRequired && s.clientApprovalStatus === "pending"
    ).length;
    const taskApprovals = projectTasks.filter(
      (t) => t.status === "review" || t.status === "submitted_for_review" || (t as any).approvalStatus === "pending"
    ).length;
    return stageApprovals + taskApprovals;
  }, [stages, projectTasks]);

  // Lead / Staff display
  const teamLead = users.find((u) => u.id === project.teamLeadId);
  const assignedStaff = users.filter((u) => (project.staffIds || []).includes(u.id));
  const allTeamMembers = useMemo(() => {
    const list: Array<{ user: (typeof users)[0]; isLead: boolean }> = [];
    if (teamLead) {
      list.push({ user: teamLead, isLead: true });
    }
    assignedStaff.forEach((s) => {
      if (!teamLead || s.id !== teamLead.id) {
        list.push({ user: s, isLead: false });
      }
    });
    return list;
  }, [teamLead, assignedStaff]);

  const inactiveStaff = useMemo(() => {
    return users.filter((u) => (project.inactiveStaffIds || []).includes(u.id));
  }, [users, project.inactiveStaffIds]);

  // Current stage checklist tasks
  const currentStageTasks = useMemo(() => {
    if (!currentStage) return [];
    return projectTasks.filter((t) => t.stageId === currentStage.id);
  }, [projectTasks, currentStage]);

  const currentStageDoneCount = currentStageTasks.filter(
    (t) => isTaskCompleted(t.status)
  ).length;

  const currentStagePct = currentStageTasks.length > 0
    ? Math.round((currentStageDoneCount / currentStageTasks.length) * 100)
    : 0;

  // Status donut chart distribution
  const todoCount = openTasks.filter((t) => t.status === "todo" || (t as any).status === "backlog").length;
  // shared definition (task-overview.ts): in progress and NOT blocked, same as the Tasks page strip and Team Workload
  const inProgressCount = openTasks.filter((t) => isOverviewInProgress(t)).length;
  const inReviewCount = openTasks.filter((t) => t.status === "review" || t.status === "submitted_for_review").length;
  const totalOpenCount = openTasks.length;

  // Donut SVG parameters
  const circumference = 326.7; // 2 * PI * 52
  const todoDash = totalOpenCount > 0 ? (todoCount / totalOpenCount) * circumference : 0;
  const inProgDash = totalOpenCount > 0 ? (inProgressCount / totalOpenCount) * circumference : 0;
  const inReviewDash = totalOpenCount > 0 ? (inReviewCount / totalOpenCount) * circumference : 0;

  // Filtered tasks for milestone view
  const filteredTasks = useMemo(() => {
    return projectTasks.filter((task) => {
      if (activeFilter === "mine") {
        return task.assigneeId === user?.id;
      }
      if (activeFilter === "priority") {
        return task.priority === "high" || (task as any).priority === "urgent" || (task as any).priority === "High";
      }
      if (activeFilter === "overdue") {
        if (isTaskCompleted(task.status) || task.status === "cancelled") return false;
        if (!task.dueDate) return false;
        try {
          return isBefore(parseISO(task.dueDate), now);
        } catch {
          return false;
        }
      }
      if (activeFilter === "done") {
        return isTaskCompleted(task.status);
      }
      // "All" is the working list: finished tasks have their own "Done" filter.
      return !isTaskCompleted(task.status);
    });
  }, [projectTasks, activeFilter, user?.id, now]);

  // Toggle task done
  const handleToggleTask = (task: Task, e: React.MouseEvent) => {
    e.stopPropagation();
    if (readOnly || task.status === "cancelled") return;
    const isDone = isTaskCompleted(task.status);
    updateTaskMutation.mutate({
      taskId: task.id,
      data: { status: isDone ? "todo" : "completed" },
    });
  };

  const selectedTask = projectTasks.find((t) => t.id === selectedTaskId);

  return (
    <div style={{ marginTop: 20 }}>
      {/* 3 KPI Cards at Top */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: 12,
        }}
      >
        {/* Milestone card (spans 2 columns on desktop) */}
        <div
          className="pw-card pw-s2"
          style={{
            gridColumn: "span 2",
            display: "flex",
            gap: 28,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <div style={{ minWidth: 130 }}>
            <div className="pw-lbl">Milestone</div>
            <div className="pw-big" style={{ marginTop: 8 }}>
              {totalStages > 0 ? activeStageIndex + 1 : 0}
              <span style={{ color: "#8c8c8c", fontWeight: 300 }}>/{totalStages}</span>
            </div>
            <div className="pw-bar" style={{ marginTop: 12, width: 130 }}>
              <i style={{ width: `${milestoneProgressPct}%` }} />
            </div>
            <div className="pw-sub" style={{ marginTop: 6 }}>
              {milestoneProgressPct}% completed
            </div>
          </div>

          <div
            style={{
              width: 1,
              alignSelf: "stretch",
              background: "#232323",
            }}
          />

          <div
            style={{
              display: "flex",
              gap: 32,
              flex: 1,
              justifyContent: "space-around",
              flexWrap: "wrap",
            }}
          >
            <div>
              <div className="pw-lbl">Open</div>
              <div className="pw-big" style={{ marginTop: 8 }}>
                {openTasks.length}
              </div>
            </div>
            <div>
              <div className="pw-lbl">Priority</div>
              <div className="pw-big" style={{ marginTop: 8 }}>
                {priorityTasks.length}
              </div>
            </div>
            <div>
              <div className="pw-lbl" style={{ color: "#ff6a33" }}>
                Overdue
              </div>
              <div className="pw-big" style={{ marginTop: 8, color: "#ff6a33" }}>
                {overdueTasks.length}
              </div>
            </div>
          </div>

          <span
            className={`pw-chip ${overdueTasks.length > 0 ? "pw-c-od" : "pw-c-done"}`}
            style={{ alignSelf: "flex-start" }}
          >
            {overdueTasks.length > 0 ? "Risk" : "On Track"}
          </span>
        </div>

        {/* Approvals card */}
        <div
          className="pw-card"
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div className="pw-lbl">Approvals</div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
            }}
          >
            <div className="pw-big" style={{ fontSize: 40 }}>
              {pendingApprovalsCount}
            </div>
            <button
              type="button"
              className="pw-fil"
              onClick={() => setActiveFilter("priority")}
            >
              Review all
            </button>
          </div>
        </div>

        {/* Staff card */}
        <div
          className="pw-card"
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "flex-start",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
              flexShrink: 0,
            }}
          >
            <div className="pw-lbl">Team</div>
            {allTeamMembers.length > 0 && (
              <span className="pw-sub">
                {allTeamMembers.length} {allTeamMembers.length === 1 ? "member" : "members"}
              </span>
            )}
          </div>

          {allTeamMembers.length === 0 ? (
            <div style={{ color: "#8c8c8c", fontSize: 13, fontStyle: "italic", padding: "6px 0" }}>
              No team assigned
            </div>
          ) : (
            <div
              className="pw-card-scroll"
              style={{
                maxHeight: 240,
                display: "flex",
                flexDirection: "column",
                gap: 10,
                paddingRight: 4,
              }}
            >
              {allTeamMembers.map(({ user: member, isLead }) => {
                const initials =
                  member.avatarInitials ||
                  member.name
                    ?.split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase() ||
                  "—";

                return (
                  <div
                    key={member.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "2px 0",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                      <div className="pw-av">{initials}</div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: "#ffffff",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                          title={member.name}
                        >
                          {member.name}
                        </div>
                        <div
                          className="pw-sub"
                          style={{
                            fontSize: 11,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {member.designation || (member.role ? member.role.replace("_", " ") : "Member")}
                        </div>
                      </div>
                    </div>

                    {isLead ? (
                      <span
                        className="pw-chip pw-c-prog"
                        style={{ fontSize: 10, padding: "2px 8px", flexShrink: 0 }}
                      >
                        Lead
                      </span>
                    ) : canManageMembers ? (
                      <button
                        type="button"
                        onClick={() => handleDeactivateMember(member.id, member.name)}
                        title="Deactivate from project"
                        style={{
                          background: "none",
                          border: "none",
                          color: "#8c8c8c",
                          cursor: "pointer",
                          padding: "2px 4px",
                          borderRadius: 4,
                          display: "inline-flex",
                          alignItems: "center",
                          opacity: 0.6,
                          transition: "all 0.15s ease",
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = "#FF9A8F";
                          e.currentTarget.style.opacity = "1";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = "#8c8c8c";
                          e.currentTarget.style.opacity = "0.6";
                        }}
                      >
                        <UserMinus size={13} />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {/* Collapsible Inactive Members Section */}
          {inactiveStaff.length > 0 && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #2B2B2B" }}>
              <button
                type="button"
                onClick={() => setShowInactiveMembers((v) => !v)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  background: "none",
                  border: "none",
                  padding: "4px 0",
                  cursor: "pointer",
                  color: "#8C877D",
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                <span>Inactive Members ({inactiveStaff.length})</span>
                <ChevronDown
                  size={13}
                  style={{
                    transform: showInactiveMembers ? "rotate(180deg)" : "rotate(0deg)",
                    transition: "transform 0.15s ease",
                  }}
                />
              </button>

              {showInactiveMembers && (
                <div
                  className="pw-card-scroll"
                  style={{
                    maxHeight: 180,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                    marginTop: 10,
                    paddingRight: 4,
                  }}
                >
                  {inactiveStaff.map((member) => (
                    <div
                      key={member.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        padding: "2px 0",
                        opacity: 0.8,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                        <div className="pw-av" style={{ opacity: 0.6 }}>
                          {member.avatarInitials || member.name?.slice(0, 2).toUpperCase()}
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 500,
                              color: "#CFCAC4",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                            title={member.name}
                          >
                            {member.name}
                          </div>
                          <div
                            className="pw-sub"
                            style={{
                              fontSize: 11,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {member.designation || (member.role ? member.role.replace("_", " ") : "Member")}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        <span
                          style={{
                            fontSize: 10,
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "rgba(140, 135, 125, 0.15)",
                            color: "#8C877D",
                            border: "1px solid rgba(140, 135, 125, 0.3)",
                          }}
                        >
                          Inactive
                        </span>
                        {canManageMembers && (
                          <button
                            type="button"
                            onClick={() => handleReactivateMember(member.id, member.name)}
                            style={{
                              padding: "2px 8px",
                              background: "rgba(111, 220, 149, 0.12)",
                              border: "1px solid rgba(111, 220, 149, 0.3)",
                              borderRadius: 4,
                              color: "#6FDC95",
                              fontSize: 11,
                              cursor: "pointer",
                              fontWeight: 500,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                            }}
                          >
                            <RotateCcw size={10} />
                            Reactivate
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2-Column Body */}
      <section
        className="pw-body"
        style={{
          display: "grid",
          gridTemplateColumns: "340px 1fr",
          gap: 12,
          marginTop: 12,
          alignItems: "start",
        }}
      >
        {/* Left Column (340px) */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Current Stage Card */}
          <div className="pw-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div className="pw-lbl">Current stage</div>
              <span className="pw-sub">
                {currentStageDoneCount}/{currentStageTasks.length} tasks
              </span>
            </div>
            <div style={{ fontSize: 20, marginTop: 10, color: "#ffffff", fontWeight: 500 }}>
              <span style={{ color: "#e0a030", marginRight: 6 }}>–</span>
              {currentStage?.name || "No active stage"}
            </div>
            <div className="pw-bar" style={{ marginTop: 12 }}>
              <i style={{ width: `${currentStagePct}%` }} />
            </div>

            <div
              className="pw-card-scroll"
              style={{
                maxHeight: 260,
                marginTop: 16,
                display: "flex",
                flexDirection: "column",
                gap: 14,
                fontSize: 14,
                paddingRight: 4,
              }}
            >
              {currentStageTasks.length === 0 ? (
                <div style={{ color: "#8c8c8c", fontSize: 12, fontStyle: "italic" }}>
                  No tasks in current stage
                </div>
              ) : (
                currentStageTasks.map((t) => {
                  const isDone = isTaskCompleted(t.status);
                  const isInProg = t.status === "in_progress";

                  return (
                    <div
                      key={t.id}
                      onClick={() => setSelectedTaskId(t.id)}
                      style={{
                        display: "flex",
                        gap: 12,
                        alignItems: "center",
                        cursor: "pointer",
                      }}
                    >
                      <div
                        className={`pw-chk ${isDone ? "d" : ""}`}
                        onClick={(e) => handleToggleTask(t, e)}
                        style={{
                          borderColor: isDone ? "#4f9a72" : isInProg ? "#e0a030" : "#444",
                        }}
                      >
                        {isDone ? (
                          <Check size={12} strokeWidth={3} color="#080808" />
                        ) : isInProg ? (
                          <i
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: "50%",
                              background: "#e0a030",
                            }}
                          />
                        ) : null}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            color: isDone ? "#8c8c8c" : "#ffffff",
                            textDecoration: isDone ? "line-through" : "none",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {t.title}
                        </div>
                        <div className="pw-sub">
                          {isDone ? "Completed" : isInProg ? "Started" : "Upcoming"}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Open Tasks by Status Donut Card */}
          <div className="pw-card">
            <div className="pw-lbl">Open tasks by status</div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 20,
                marginTop: 14,
              }}
            >
              <svg viewBox="0 0 140 140" width="130" height="130" aria-label={`${totalOpenCount} open tasks`}>
                <g fill="none" strokeWidth="14" transform="rotate(-90 70 70)">
                  {/* Todo arc */}
                  {todoDash > 0 && (
                    <circle
                      cx="70"
                      cy="70"
                      r="52"
                      stroke="#4f9a72"
                      strokeDasharray={`${todoDash} ${circumference}`}
                      strokeDashoffset="0"
                    />
                  )}
                  {/* In progress arc */}
                  {inProgDash > 0 && (
                    <circle
                      cx="70"
                      cy="70"
                      r="52"
                      stroke="#e0a030"
                      strokeDasharray={`${inProgDash} ${circumference}`}
                      strokeDashoffset={`-${todoDash}`}
                    />
                  )}
                  {/* In review arc */}
                  {inReviewDash > 0 && (
                    <circle
                      cx="70"
                      cy="70"
                      r="52"
                      stroke="#555555"
                      strokeDasharray={`${inReviewDash} ${circumference}`}
                      strokeDashoffset={`-${todoDash + inProgDash}`}
                    />
                  )}
                  {totalOpenCount === 0 && (
                    <circle cx="70" cy="70" r="52" stroke="#222222" />
                  )}
                </g>
                <text
                  x="70"
                  y="76"
                  textAnchor="middle"
                  fill="#fff"
                  fontSize="28"
                  fontFamily="Poppins, sans-serif"
                  fontWeight="500"
                >
                  {totalOpenCount}
                </text>
              </svg>

              <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
                <div style={{ color: "#cfcfcf" }}>
                  <i
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: "#4f9a72",
                      marginRight: 8,
                    }}
                  />
                  To do · {todoCount}
                </div>
                <div style={{ color: "#cfcfcf" }}>
                  <i
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: "#e0a030",
                      marginRight: 8,
                    }}
                  />
                  In progress · {inProgressCount}
                </div>
                <div style={{ color: "#cfcfcf" }}>
                  <i
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: "#555555",
                      marginRight: 8,
                    }}
                  />
                  In review · {inReviewCount}
                </div>
              </div>
            </div>
          </div>

          {/* Needs Attention Card */}
          <div className="pw-card" style={{ padding: 0, overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "16px 18px" }}>
              <div className="pw-lbl" style={{ color: "#ff6a33" }}>
                Needs attention
              </div>
              <span className="pw-sub">{overdueTasks.length} overdue</span>
            </div>
            {overdueTasks.length === 0 ? (
              <div style={{ padding: "14px 18px", color: "#8c8c8c", fontSize: 13 }}>
                No overdue tasks requiring attention.
              </div>
            ) : (
              <div
                className="pw-card-scroll"
                style={{
                  maxHeight: 260,
                }}
              >
                {overdueTasks.map((t) => {
                  const stageName = stages.find((s) => s.id === t.stageId)?.name || "Project";
                  const daysLate = t.dueDate
                    ? Math.max(1, differenceInDays(now, parseISO(t.dueDate)))
                    : 0;

                  return (
                    <div
                      key={t.id}
                      onClick={() => setSelectedTaskId(t.id)}
                      style={{
                        padding: "12px 18px",
                        borderTop: "1px solid #1d1d1d",
                        fontSize: 13,
                        cursor: "pointer",
                      }}
                    >
                      <div
                        style={{
                          color: "#FFFFFF",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {t.title}
                      </div>
                      <div className="pw-sub" style={{ marginTop: 2 }}>
                        {stageName} · {daysLate} {daysLate === 1 ? "day" : "days"} late
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Milestones & tasks */}
        <div className="pw-card" style={{ padding: 0, overflowX: "auto" }}>
          {/* Header & Filters */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "16px 18px",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div>
              <div style={{ fontSize: 18, color: "#FFFFFF", fontWeight: 500 }}>
                Milestones &amp; tasks
              </div>
              <div className="pw-sub" style={{ marginTop: 2 }}>
                Tasks are grouped under their milestone
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className={`pw-fil ${activeFilter === "all" ? "on" : ""}`}
                onClick={() => setActiveFilter("all")}
              >
                All
              </button>
              <button
                type="button"
                className={`pw-fil ${activeFilter === "mine" ? "on" : ""}`}
                onClick={() => setActiveFilter("mine")}
              >
                Mine
              </button>
              <button
                type="button"
                className={`pw-fil ${activeFilter === "priority" ? "on" : ""}`}
                onClick={() => setActiveFilter("priority")}
              >
                Priority
              </button>
              <button
                type="button"
                className={`pw-fil ${activeFilter === "overdue" ? "on" : ""}`}
                onClick={() => setActiveFilter("overdue")}
              >
                Overdue
              </button>
              <button
                type="button"
                className={`pw-fil ${activeFilter === "done" ? "on" : ""}`}
                onClick={() => setActiveFilter("done")}
              >
                Done
              </button>

              {canBulkAssign && (
                <button
                  type="button"
                  className={`pw-fil ${selectMode ? "on" : ""}`}
                  onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                >
                  {selectMode ? "Cancel selection" : "Select tasks"}
                </button>
              )}

              {canCreateTask && (
                <button
                  type="button"
                  className="pw-add"
                  onClick={() => onNewTask?.()}
                >
                  <Plus size={16} strokeWidth={2.5} />
                  Add Task
                </button>
              )}
            </div>
          </div>

          {/* Current task has nobody assigned: the project is waiting (Admin / Team Lead only) */}
          {unassignedCurrentTask && (
            <div
              role="status"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 10,
                padding: "10px 18px",
                background: "rgba(255, 166, 77, 0.08)",
                borderTop: "1px solid rgba(255, 166, 77, 0.25)",
                fontSize: 13,
                color: "#E8D9C4",
              }}
            >
              <AlertTriangle size={15} color="#FFC38A" style={{ flexShrink: 0 }} />
              <span style={{ flex: "1 1 260px" }}>
                The current task <strong>{unassignedCurrentTask.title}</strong> has no assignee, so the project is waiting. Team members
                cannot start any task until it is assigned.
              </span>
              <button type="button" className="pw-fil on" onClick={() => setTaskToAssign(unassignedCurrentTask)}>
                Assign now
              </button>
            </div>
          )}

          {/* Bulk assignment bar */}
          {selectMode && (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 10,
                padding: "10px 18px",
                background: "#141a16",
                borderTop: "1px solid #1d1d1d",
                fontSize: 13,
                color: "#CFCAC4",
              }}
            >
              <span>{selectedIds.size} selected</span>
              <select
                value={bulkAssigneeId}
                onChange={(e) => setBulkAssigneeId(e.target.value)}
                aria-label="Assign selected tasks to"
                style={{ background: "#0f0f0f", color: "#EEEEEE", border: "1px solid #2b2b2b", borderRadius: 6, padding: "6px 8px", fontSize: 13 }}
              >
                <option value="">Choose team member…</option>
                {eligibleStaff.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
              <button
                type="button"
                className="pw-add"
                disabled={selectedIds.size === 0 || !bulkAssigneeId || bulkAssignMut.isPending}
                onClick={handleBulkAssign}
                style={selectedIds.size === 0 || !bulkAssigneeId || bulkAssignMut.isPending ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                {bulkAssignMut.isPending ? "Assigning…" : "Assign selected"}
              </button>
              <span className="pw-sub">Assigning does not start tasks or activate milestones.</span>
            </div>
          )}

          {/* Grouped Milestone Accordions */}
          {stages.length === 0 ? (
            <div style={{ padding: "36px 18px", textAlign: "center", color: "#8c8c8c", fontSize: 13 }}>
              No milestones created yet.
              {onNewStage && (
                <div style={{ marginTop: 12 }}>
                  <button type="button" className="pw-fil on" onClick={onNewStage}>
                    + Create Milestone
                  </button>
                </div>
              )}
            </div>
          ) : (
            stages.map((stage, sIdx) => {
              const stageTasks = filteredTasks.filter((t) => t.stageId === stage.id);
              const allStageTasks = projectTasks.filter((t) => t.stageId === stage.id);
              const stageDoneTasks = allStageTasks.filter(
                (t) => isTaskCompleted(t.status)
              );
              const stageOverdue = allStageTasks.filter((t) => {
                if (isTaskCompleted(t.status) || t.status === "cancelled" || !t.dueDate) return false;
                try {
                  return isBefore(parseISO(t.dueDate), now);
                } catch {
                  return false;
                }
              });

              const isStageOpen = openStages[stage.id] !== undefined ? openStages[stage.id] : sIdx === activeStageIndex;
              const isCurrent = stage.id === project.currentStageId || sIdx === activeStageIndex;
              const isCompleted = stage.status === "completed";
              const stagePct = allStageTasks.length > 0
                ? Math.round((stageDoneTasks.length / allStageTasks.length) * 100)
                : isCompleted ? 100 : 0;

              return (
                <div key={stage.id}>
                  {/* Milestone Accordion Header */}
                  <div
                    className="pw-ms"
                    style={{ background: isCurrent ? "#141a16" : "transparent" }}
                    onClick={() => toggleStageOpen(stage.id)}
                  >
                    <div
                      className="pw-mn"
                      style={{
                        background: isCurrent ? "#2f6b4f" : "#1a1a1a",
                        color: isCurrent ? "#ffffff" : "#9a9a9a",
                        fontWeight: isCurrent ? 600 : 400,
                      }}
                    >
                      M{sIdx + 1}
                    </div>

                    <div>
                      <div style={{ color: "#ffffff", fontWeight: 500 }}>{stage.name}</div>
                      <div className="pw-sub">
                        {isCurrent ? "Current milestone" : isCompleted ? "Completed" : "Upcoming"}
                        {selectMode && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const ids = allStageTasks.filter(isSelectable).map((t) => t.id);
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                const allOn = ids.length > 0 && ids.every((id) => next.has(id));
                                ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
                                return next;
                              });
                            }}
                            style={{ marginLeft: 8, background: "none", border: "none", color: "#6FDC95", cursor: "pointer", fontSize: 11, padding: 0, textDecoration: "underline" }}
                          >
                            Select milestone
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="pw-bar">
                        <i style={{ width: `${stagePct}%` }} />
                      </div>
                      <div className="pw-sub" style={{ marginTop: 4 }}>
                        {stageDoneTasks.length}/{allStageTasks.length} tasks
                      </div>
                    </div>

                    <div>
                      {stageOverdue.length > 0 ? (
                        <span className="pw-chip pw-c-od">{stageOverdue.length} overdue</span>
                      ) : isCompleted ? (
                        <span className="pw-chip pw-c-done">Completed</span>
                      ) : isCurrent ? (
                        <span className="pw-chip pw-c-prog">In progress</span>
                      ) : (
                        <span className="pw-chip pw-c-up">Upcoming</span>
                      )}
                    </div>

                    <div style={{ color: "#8c8c8c", display: "grid", placeItems: "center" }}>
                      {isStageOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                    </div>
                  </div>

                  {/* Task List under Milestone (when expanded) */}
                  {isStageOpen && (
                    <div>
                      {stageTasks.length === 0 ? (
                        <div
                          style={{
                            padding: "12px 18px 12px 64px",
                            fontSize: 13,
                            color: "#8c8c8c",
                            borderTop: "1px solid #1d1d1d",
                            fontStyle: "italic",
                          }}
                        >
                          {activeFilter === "all" && allStageTasks.length > 0 && stageDoneTasks.length === allStageTasks.length ? "All tasks in this milestone are done. See the Done filter." : "No tasks match current filter in this milestone."}
                        </div>
                      ) : (
                        <div
                          className="pw-card-scroll"
                          style={{
                            maxHeight: 360,
                          }}
                        >
                          {stageTasks.map((t) => {
                            const isDone = isTaskCompleted(t.status);
                            const isCancelled = t.status === "cancelled";
                            const isInProg = t.status === "in_progress";
                            const isOver = t.dueDate && !isDone && !isCancelled && isBefore(parseISO(t.dueDate), now);

                            const assignee = users.find((u) => u.id === t.assigneeId) || (t as any).assignee;
                            const initials = assignee
                              ? (assignee.avatarInitials ||
                                 assignee.name
                                   ?.split(" ")
                                   .map((n: string) => n[0])
                                   .join("")
                                   .slice(0, 2)
                                   .toUpperCase())
                              : "—";

                            const dueDateLabel = t.dueDate
                              ? format(parseISO(t.dueDate), "dd MMM")
                              : "—";

                            return (
                              <div
                                key={t.id}
                                className="pw-trow"
                                onClick={() => (selectMode ? (isSelectable(t) && toggleSelected(t.id)) : setSelectedTaskId(t.id))}
                                style={{ cursor: "pointer" }}
                              >
                                {selectMode ? (
                                  <input
                                    type="checkbox"
                                    aria-label={`Select ${t.title}`}
                                    checked={selectedIds.has(t.id)}
                                    disabled={!isSelectable(t)}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={() => toggleSelected(t.id)}
                                    style={{ width: 16, height: 16, accentColor: "#2F7556" }}
                                  />
                                ) : (
                                <div
                                  className={`pw-chk ${isDone ? "d" : ""}`}
                                  onClick={(e) => handleToggleTask(t, e)}
                                  style={{
                                    borderColor: isDone ? "#4f9a72" : isCancelled ? "#555" : isOver ? "#ff6a33" : "#444",
                                    opacity: isCancelled ? 0.35 : 1,
                                    cursor: isCancelled ? "not-allowed" : "pointer",
                                  }}
                                >
                                  {isDone && <Check size={12} strokeWidth={3} color="#080808" />}
                                </div>
                                )}

                                <div
                                  style={{
                                    color: isDone ? "#8c8c8c" : isCancelled ? "#7a7a7a" : "#EEEEEE",
                                    textDecoration: isDone || isCancelled ? "line-through" : "none",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {t.title}
                                  {(taskTimes?.byTask?.[t.id] ?? 0) > 0 && (
                                    <span title="Tracked work time on this task" style={{ marginLeft: 8, fontSize: 11, color: "#6FDC95", textDecoration: "none" }}>
                                      {formatWorkSeconds(taskTimes!.byTask[t.id])}
                                    </span>
                                  )}
                                  <span style={{ marginLeft: 8, verticalAlign: "middle" }}>
                                    <ClientRevisionTaskBadge taskId={t.id} status={t.status} compact />
                                  </span>
                                </div>

                                <div>
                                  {isCancelled ? (
                                    <span
                                      className="pw-chip"
                                      style={{
                                        background: "rgba(255, 107, 94, 0.12)",
                                        color: "#FF9A8F",
                                        border: "1px solid rgba(255, 107, 94, 0.25)",
                                      }}
                                    >
                                      Cancelled
                                    </span>
                                  ) : isDone ? (
                                    <span className="pw-chip pw-c-done">Done</span>
                                  ) : isOver ? (
                                    <span className="pw-chip pw-c-od">Overdue</span>
                                  ) : isInProg ? (
                                    <span className="pw-chip pw-c-prog">Started</span>
                                  ) : (
                                    <span className="pw-chip pw-c-up">Upcoming</span>
                                  )}
                                </div>

                                <div className="pw-av">{initials}</div>

                                <div
                                  className="pw-sub"
                                  style={{
                                    color: isCancelled ? "#555" : isOver ? "#ff6a33" : isInProg ? "#e0a030" : "#8c8c8c",
                                    textAlign: "right",
                                  }}
                                >
                                  {dueDateLabel}
                                </div>

                                <div style={{ display: "flex", justifyContent: "center" }}>
                                  <TaskActionMenu
                                    task={t}
                                    project={project}
                                    onEdit={() => setSelectedTaskId(t.id)}
                                    onAssign={() => setTaskToAssign(t)}
                                    onCancelTask={() => setTaskToCancel(t)}
                                    onDeleteTask={() => setTaskToDelete(t)}
                                    onArchiveTask={() => setTaskToArchive(t)}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Add task row (Admin / Team Lead only) */}
                      {canCreateTask && (
                      <div
                        className="pw-trow"
                        onClick={() => onNewTask?.(stage.id)}
                        style={{
                          color: "#8c8c8c",
                          fontSize: 13,
                          cursor: "pointer",
                        }}
                      >
                        <Plus size={16} strokeWidth={2} />
                        <div>Add task to {stage.name}</div>
                        <div />
                        <div />
                        <div />
                        <div />
                      </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Task Drawer for viewing/editing tasks */}
      {selectedTaskId && (
        <TaskDrawer
          taskId={selectedTaskId}
          onClose={() => setSelectedTaskId(null)}
          readonly={readOnly}
        />
      )}

      {/* Quick assign / reassign (any milestone) */}
      <AssignTaskDialog
        task={taskToAssign}
        project={project}
        open={!!taskToAssign}
        onClose={() => setTaskToAssign(null)}
      />

      {/* Task Lifecycle Dialogs */}
      <CancelTaskDialog
        task={taskToCancel}
        open={!!taskToCancel}
        onClose={() => setTaskToCancel(null)}
      />

      <DeleteTaskDialog
        task={taskToDelete}
        open={!!taskToDelete}
        onClose={() => setTaskToDelete(null)}
        onSwitchToCancel={() => {
          const t = taskToDelete;
          setTaskToDelete(null);
          setTaskToCancel(t);
        }}
        onSwitchToArchive={() => {
          const t = taskToDelete;
          setTaskToDelete(null);
          setTaskToArchive(t);
        }}
      />

      <ArchiveTaskDialog
        task={taskToArchive}
        open={!!taskToArchive}
        onClose={() => setTaskToArchive(null)}
      />
    </div>
  );
}
