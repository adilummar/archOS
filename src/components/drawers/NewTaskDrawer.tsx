import { useCreateTask, useOverrideTask } from "@/hooks/useTasks";
import { useHolidays } from "@/hooks/useHolidays";
import { useProjects, useProjectStages } from "@/hooks/useProjects";
import { useStaff } from "@/hooks/useStaff";
import { isWorkingDay, getNextWorkingDay } from "@/lib/working-days";

import { useState, useMemo, useEffect } from "react";
import { Drawer } from "../shared/Drawer";
import { useFirmStore } from "@/lib/store/firm.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { useProjectStore } from "@/lib/store/project.store";

import { toast } from "@/lib/store/toast.store";
import { format } from "date-fns";
import type { Priority, Project } from "@/lib/store/types";

interface Props {
  open: boolean;
  onClose: () => void;
  projectId?: string;
  projects?: Project[];
}

export function NewTaskDrawer({ open, onClose, projectId, projects: initialProjects }: Props) {
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);
  const createTaskMut = useCreateTask(firm?.id || "");
  const overrideTaskMut = useOverrideTask(firm?.id || "");
  const users = useFirmStore((s) => s.users);
  const storeProjects = useProjectStore((s) => s.projects);

  const {
    data: apiProjects = [],
    isLoading: isProjectsLoading,
    error: projectsError,
    refetch: refetchProjects,
  } = useProjects(firm?.id || "");

  const { data: staffUsers = [] } = useStaff(firm?.id || "");
  const directoryUsers = staffUsers.length > 0 ? staffUsers : users;
  const activeStaff = useMemo(() => {
    return directoryUsers.filter((u) => (!u.firmId || u.firmId === firm?.id) && u.status === "active");
  }, [directoryUsers, firm?.id]);

  const availableProjects = useMemo(() => {
    const source = (initialProjects && initialProjects.length > 0)
      ? initialProjects
      : (apiProjects.length > 0 ? apiProjects : storeProjects);
    return source.filter(
      (p) => (!p.firmId || p.firmId === firm?.id) && (p.status as string) !== "archived" && p.status !== "cancelled"
    );
  }, [initialProjects, apiProjects, storeProjects, firm?.id]);

  const isActuallyLoadingProjects = (!initialProjects || initialProjects.length === 0) && isProjectsLoading;

  const [selectedProjectId, setSelectedProjectId] = useState(projectId || "");
  const activeProjectId = projectId || selectedProjectId;

  const project = useMemo(() => {
    return availableProjects.find((p) => p.id === activeProjectId);
  }, [availableProjects, activeProjectId]);

  // Dedicated query to fetch stages for the currently selected project
  const {
    data: fetchedStages,
    isLoading: isStagesLoading,
    error: stagesError,
    refetch: refetchStages,
  } = useProjectStages(firm?.id || "", activeProjectId);

  const projectStages = useMemo(() => {
    if (activeProjectId && fetchedStages !== undefined) {
      return (fetchedStages || [])
        .filter((s) => !s.isArchived)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }
    return (project?.stages || [])
      .filter((s) => !s.isArchived)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [activeProjectId, fetchedStages, project]);

  const eligibleAssignees = useMemo(() => {
    return activeStaff.filter((u) => {
      if (!project) return true;
      const isLead = u.id === project.teamLeadId;
      const isMember = (project.staffIds || []).includes(u.id);
      const isInactive = (project.inactiveStaffIds || []).includes(u.id);
      if (isInactive) return false;
      if (project.staffIds && project.staffIds.length > 0) {
        return isLead || isMember;
      }
      return true;
    });
  }, [activeStaff, project]);

  const { data: holidaysData } = useHolidays(firm?.id || "");
  const calendar = useMemo(() => {
    return holidaysData?.calendar || {
      workweekDays: firm?.workweekDays || [1, 2, 3, 4, 5],
      saturdayPolicy: (firm as any)?.saturdayPolicy || "all_off",
      holidays: [],
      timezone: firm?.timezone || "Asia/Kolkata",
    };
  }, [holidaysData, firm]);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [stageId, setStageId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [overrideModal, setOverrideModal] = useState<{ open: boolean } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const workingDayCheck = useMemo(() => {
    if (!dueDate) return { isWorking: true };
    return isWorkingDay(dueDate, calendar);
  }, [dueDate, calendar]);

  const nextWorkingDate = useMemo(() => {
    if (!dueDate || workingDayCheck.isWorking) return null;
    return format(getNextWorkingDay(dueDate, calendar), "yyyy-MM-dd");
  }, [dueDate, workingDayCheck, calendar]);

  // Sync projectId when prop changes
  useEffect(() => {
    if (projectId) {
      setSelectedProjectId(projectId);
      setStageId("");
    }
  }, [projectId]);

  // If current stageId is not in projectStages, reset to ""
  useEffect(() => {
    if (!open) return;
    if (stageId && projectStages.length > 0) {
      const exists = projectStages.some((s) => s.id === stageId);
      if (!exists) {
        setStageId("");
      }
    }
  }, [open, projectStages, stageId]);

  // Reset assignee if no longer eligible under the selected project
  useEffect(() => {
    if (assigneeId && eligibleAssignees.length > 0) {
      const stillEligible = eligibleAssignees.some((s) => s.id === assigneeId);
      if (!stillEligible) {
        setAssigneeId("");
      }
    }
  }, [assigneeId, eligibleAssignees]);

  // Reset form upon opening
  useEffect(() => {
    if (open) {
      setError("");
      setIsSubmitting(false);
      setTitle("");
      setDescription("");
      setDueDate("");
      setPriority("normal");
      setAssigneeId("");
      setStageId("");
      if (!projectId) {
        setSelectedProjectId("");
      }
    }
  }, [open, projectId]);

  const handleSubmit = async () => {
    if (!firm || !user) return;
    if (!selectedProjectId) return setError("Project is required");
    if (!title.trim()) return setError("Title is required");
    if (!stageId) return setError("Stage is required");
    if (!assigneeId) return setError("Assignee is required");

    if (dueDate) {
      const check = isWorkingDay(dueDate, calendar);
      if (!check.isWorking) {
        return setError(`Selected due date is a non-working day (${check.reason || "Weekly Off / Holiday"}). Please select a valid working day.`);
      }
    }

    if (dueDate && firm!.minimumTaskLeadTimeDays > 0) {
      const due = new Date(dueDate);
      const today = new Date();
      today.setHours(0,0,0,0); due.setHours(0,0,0,0);
      const diffDays = Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays < firm!.minimumTaskLeadTimeDays) {
        setOverrideModal({ open: true });
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const newTask = await createTaskMut.mutateAsync({
        firmId: firm!.id,
        projectId: selectedProjectId,
        stageId,
        title: title.trim(),
        description: description.trim(),
        assigneeId,
        assignerId: user!.id,
        priority,
        dueDate: dueDate ? new Date(dueDate) : undefined,
      });
      
      
      
      toast("Task created successfully", "success");
      onClose();
    } catch (err: any) {
      setError(err.message || "Failed to create task");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Drawer open={open} onClose={onClose} title="New Task" width={400}>
      <div style={{ padding: "24px 28px", display: "flex", flexDirection: "column", gap: 16 }}>
        {error && (
          <div style={{ padding: "10px", background: "var(--color-destructive)", color: "white", borderRadius: "var(--radius-sm)", fontSize: "13px" }}>
            {error}
          </div>
        )}

        {!projectId && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <label style={{ fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)" }}>
                Project <span style={{ color: "var(--color-destructive)" }}>*</span>
              </label>
              {isActuallyLoadingProjects && (
                <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                  Loading projects...
                </span>
              )}
            </div>
            <select 
              value={selectedProjectId} 
              onChange={(e) => {
                const nextProjId = e.target.value;
                setSelectedProjectId(nextProjId);
                // Immediately clear selected stage on project change
                setStageId("");
              }}
              disabled={isActuallyLoadingProjects || availableProjects.length === 0}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-input)",
                color: "var(--color-text-primary)",
                opacity: isActuallyLoadingProjects ? 0.7 : 1,
              }}
            >
              <option value="" disabled>
                {isActuallyLoadingProjects
                  ? "Loading projects..."
                  : availableProjects.length === 0
                  ? "No eligible projects found"
                  : "Select a project"}
              </option>
              {availableProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            {projectsError && (
              <div
                style={{
                  marginTop: 6,
                  padding: "6px 10px",
                  background: "rgba(255, 107, 94, 0.12)",
                  border: "1px solid rgba(255, 107, 94, 0.3)",
                  borderRadius: 6,
                  fontSize: 12,
                  color: "#FF6B5E",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span>Failed to load projects.</span>
                <button
                  type="button"
                  onClick={() => refetchProjects()}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#FFFFFF",
                    textDecoration: "underline",
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: 500,
                  }}
                >
                  Retry
                </button>
              </div>
            )}
            {!isActuallyLoadingProjects && !projectsError && availableProjects.length === 0 && (
              <div style={{ marginTop: 6, fontSize: 11, color: "var(--color-text-muted)", lineHeight: 1.4 }}>
                No active projects available to create tasks in this firm.
              </div>
            )}
          </div>
        )}

        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>Title</label>
          <input 
            type="text" 
            value={title} 
            onChange={(e) => setTitle(e.target.value)} 
            placeholder="E.g., Review floor plans"
            style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
          />
        </div>

        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <label style={{ fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)" }}>
              Stage <span style={{ color: "var(--color-destructive)" }}>*</span>
            </label>
            {isStagesLoading && (
              <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                Loading stages...
              </span>
            )}
          </div>
          <select 
            value={stageId} 
            onChange={(e) => setStageId(e.target.value)}
            disabled={!activeProjectId || isStagesLoading || projectStages.length === 0}
            style={{
              width: "100%",
              padding: "8px 12px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--color-border)",
              background: "var(--color-bg-input)",
              color: "var(--color-text-primary)",
              opacity: !activeProjectId || isStagesLoading || projectStages.length === 0 ? 0.6 : 1,
            }}
          >
            {!activeProjectId ? (
              <option value="" disabled>Select a project first</option>
            ) : isStagesLoading ? (
              <option value="" disabled>Loading stages...</option>
            ) : stagesError ? (
              <option value="" disabled>Failed to load stages</option>
            ) : projectStages.length === 0 ? (
              <option value="" disabled>No stages available for this project</option>
            ) : (
              <>
                <option value="" disabled>Select a stage</option>
                {projectStages.map((stage) => (
                  <option key={stage.id} value={stage.id}>{stage.name}</option>
                ))}
              </>
            )}
          </select>
          {stagesError && (
            <div
              style={{
                marginTop: 6,
                padding: "6px 10px",
                background: "rgba(255, 107, 94, 0.12)",
                border: "1px solid rgba(255, 107, 94, 0.3)",
                borderRadius: 6,
                fontSize: 12,
                color: "#FF6B5E",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span>Failed to load stages.</span>
              <button
                type="button"
                onClick={() => refetchStages()}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#FFFFFF",
                  textDecoration: "underline",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                Retry
              </button>
            </div>
          )}
        </div>

        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>
            Assignee <span style={{ color: "var(--color-destructive)" }}>*</span>
          </label>
          <select 
            value={assigneeId} 
            onChange={(e) => setAssigneeId(e.target.value)}
            style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
          >
            <option value="" disabled>Select an assignee</option>
            {eligibleAssignees.length === 0 ? (
              <option value="" disabled>No eligible active members</option>
            ) : (
              eligibleAssignees.map((staff) => (
                <option key={staff.id} value={staff.id}>{staff.name}</option>
              ))
            )}
          </select>
        </div>

        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>Priority</label>
          <select 
            value={priority} 
            onChange={(e) => setPriority(e.target.value as Priority)}
            style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)" }}
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            
          </select>
        </div>

        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>Due Date</label>
          <input 
            type="date" 
            value={dueDate} 
            onChange={(e) => setDueDate(e.target.value)} 
            style={{
              width: "100%",
              padding: "8px 12px",
              borderRadius: "var(--radius-sm)",
              border: !workingDayCheck.isWorking ? "1px solid var(--color-destructive)" : "1px solid var(--color-border)",
              background: "var(--color-bg-input)",
              color: "var(--color-text-primary)",
            }}
          />
          {!workingDayCheck.isWorking && (
            <div
              style={{
                marginTop: 6,
                fontSize: "11px",
                color: "var(--color-destructive)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span>⚠️ Non-working day ({workingDayCheck.reason})</span>
              {nextWorkingDate && (
                <button
                  type="button"
                  onClick={() => setDueDate(nextWorkingDate)}
                  style={{
                    background: "rgba(111, 220, 149, 0.15)",
                    border: "1px solid rgba(111, 220, 149, 0.3)",
                    color: "var(--color-accent)",
                    borderRadius: "4px",
                    padding: "2px 8px",
                    cursor: "pointer",
                    fontSize: "11px",
                  }}
                >
                  Snap to {nextWorkingDate}
                </button>
              )}
            </div>
          )}
        </div>

        <div>
          <label style={{ display: "block", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", marginBottom: 6 }}>Description</label>
          <textarea 
            value={description} 
            onChange={(e) => setDescription(e.target.value)} 
            rows={3}
            style={{ width: "100%", padding: "8px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)", resize: "vertical" }}
          />
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 }}>
          <button onClick={onClose} style={{ padding: "8px 16px", background: "transparent", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", borderRadius: "var(--radius-sm)", cursor: "pointer" }}>
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={isSubmitting} style={{ padding: "8px 16px", background: "var(--color-accent)", border: "none", color: "white", borderRadius: "var(--radius-sm)", cursor: "pointer", opacity: isSubmitting ? 0.7 : 1 }}>
            {isSubmitting ? "Creating..." : "Create Task"}
          </button>
        </div>
      </div>
      {overrideModal?.open && (
        <div style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.5)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ background: "var(--color-bg-card)", padding: 24, borderRadius: 8, width: 300, border: "1px solid var(--color-border)" }}>
            <h3 style={{ margin: "0 0 8px 0", color: "var(--color-text-primary)" }}>Late Assignment Override</h3>
            <p style={{ margin: "0 0 16px 0", fontSize: 13, color: "var(--color-text-muted)" }}>This assignment violates the minimum lead time of {firm?.minimumTaskLeadTimeDays} days. Please provide a reason to override.</p>
            <textarea value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Reason for late assignment..." style={{ width: "100%", minHeight: 80, padding: 8, borderRadius: 4, border: "1px solid var(--color-border)", background: "var(--color-bg-input)", color: "var(--color-text-primary)", marginBottom: 16 }} />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button onClick={() => setOverrideModal(null)} style={{ padding: "6px 12px", borderRadius: 4, border: "1px solid var(--color-border)", background: "transparent", color: "var(--color-text-secondary)", cursor: "pointer" }}>Cancel</button>
              <button onClick={async () => {
                if (!overrideReason.trim()) return setError("Reason is required");
                setIsSubmitting(true);
                setOverrideModal(null);
                try {
                  const newTask = await createTaskMut.mutateAsync({
                    firmId: firm!.id,
                    projectId: selectedProjectId,
                    stageId,
                    title: title.trim(),
                    description: description.trim(),
                    assigneeId,
                    assignerId: user!.id,
                    priority,
                    dueDate: dueDate ? new Date(dueDate) : undefined,
                  });
                  const due = new Date(dueDate);
                  const today = new Date();
                  today.setHours(0,0,0,0); due.setHours(0,0,0,0);
                  const diffDays = Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
                  await overrideTaskMut.mutateAsync({ taskId: newTask.id, data: {
                    firmId: firm!.id,
                    taskId: newTask.id,
                    assigneeId: assigneeId,
                    requestedDueDate: due,
                    requiredLeadTimeDays: firm!.minimumTaskLeadTimeDays,
                    actualLeadTimeDays: diffDays, reason: overrideReason } });
                  
                  toast("Task created with override", "success");
                  onClose();
                } catch (e: any) {
                  setError(e.message);
                  setIsSubmitting(false);
                }
              }} style={{ padding: "6px 12px", borderRadius: 4, border: "none", background: "var(--color-destructive)", color: "white", cursor: "pointer" }}>Override</button>
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}









