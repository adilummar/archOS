"use client";

/**
 * Quick "Assign / Reassign staff" dialog for ONE task, opened from the task row action menu.
 *
 * It replaces the old behaviour where "Assign Staff" just opened the whole task drawer (the user then had to find the
 * small Reassign link and press Apply Changes). It calls the flexible-assignment endpoint, which changes only the
 * assignee: never the status, due date, progress or milestone, and it works for a task of any milestone.
 */

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, UserPlus, X, AlertTriangle } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { useStaff } from "@/hooks/useStaff";
import { useAssignTaskAssignee } from "@/hooks/useTasks";
import { toast } from "@/lib/store/toast.store";
import type { Task, Project } from "@/lib/store/types";

interface AssignTaskDialogProps {
  task: Task | null;
  project?: Project | null;
  open: boolean;
  onClose: () => void;
}

export function AssignTaskDialog({ task, project, open, onClose }: AssignTaskDialogProps) {
  // Hooks (staff query, mutation) live in the inner component so a closed dialog costs nothing per row.
  if (!open || !task || typeof document === "undefined") return null;
  return createPortal(<AssignTaskDialogInner task={task} project={project} onClose={onClose} />, document.body);
}

interface StaffOption {
  id: string;
  name: string;
  designation?: string;
  avatarInitials?: string;
  avatarColor?: string;
}

function AssignTaskDialogInner({ task, project, onClose }: { task: Task; project?: Project | null; onClose: () => void }) {
  const firmId = useAuthStore((s) => s.firm?.id) || "";
  const firmUsers = useFirmStore((s) => s.users);
  const { data: staffList = [], isLoading } = useStaff(firmId);
  const assignMut = useAssignTaskAssignee(firmId);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currentAssigneeId = task.assigneeId || null;
  const isReassign = !!currentAssigneeId;

  // Eligible = active staff-role members of this project. When the project's member list is not available in the
  // cache we do not filter by membership here; the server still enforces it and reports a clear error.
  const options = useMemo<StaffOption[]>(() => {
    const source: Array<StaffOption & { role?: string; status?: string }> = staffList.length > 0 ? staffList : firmUsers;
    const memberIds = project?.staffIds;
    const inactive = project?.inactiveStaffIds || [];
    return source
      .filter(
        (u) =>
          u.role === "staff" &&
          u.status === "active" &&
          (memberIds ? memberIds.includes(u.id) : true) &&
          !inactive.includes(u.id)
      )
      .map((u) => ({ id: u.id, name: u.name, designation: u.designation, avatarInitials: u.avatarInitials, avatarColor: u.avatarColor }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [staffList, firmUsers, project?.staffIds, project?.inactiveStaffIds]);

  // Close on Escape (unless a save is running).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !assignMut.isPending) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, assignMut.isPending]);

  const canSubmit = !!selectedId && selectedId !== currentAssigneeId && !assignMut.isPending;

  const handleConfirm = async () => {
    if (!selectedId || selectedId === currentAssigneeId) return;
    setError(null);
    try {
      await assignMut.mutateAsync({ taskId: task.id, assigneeId: selectedId });
      const who = options.find((o) => o.id === selectedId)?.name || "team member";
      toast(isReassign ? `Task reassigned to ${who}` : `Task assigned to ${who}`, "success");
      onClose();
    } catch (err) {
      setError((err as Error)?.message || "Could not assign this task. Please try again.");
    }
  };

  const initialsOf = (o: StaffOption) =>
    o.avatarInitials || o.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  return (
    <div className="m-dialog"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.7)",
        backdropFilter: "blur(4px)",
        padding: 16,
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !assignMut.isPending) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-task-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 440,
          maxHeight: "min(640px, 100%)",
          display: "flex",
          flexDirection: "column",
          background: "#121212",
          border: "1px solid rgba(255, 255, 255, 0.14)",
          borderRadius: 12,
          boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
          color: "#FFFFFF",
          fontFamily: "var(--font-sans)",
          animation: "fadeIn 150ms ease-out",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "20px 20px 12px" }}>
          <div
            style={{
              width: 36, height: 36, borderRadius: 10, flexShrink: 0,
              background: "rgba(143, 192, 255, 0.12)", border: "1px solid rgba(143, 192, 255, 0.3)",
              display: "flex", alignItems: "center", justifyContent: "center", color: "#8FC0FF",
            }}
          >
            <UserPlus size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="assign-task-title" style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "#F3F1EE" }}>
              {isReassign ? "Reassign task" : "Assign task"}
            </h2>
            <p
              title={task.title}
              style={{ margin: "3px 0 0", fontSize: 12, color: "#8A8580", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
              {task.title}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={assignMut.isPending}
            style={{ background: "transparent", border: "none", color: "#8A8580", cursor: "pointer", padding: 4, borderRadius: 6 }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Staff list */}
        <div style={{ padding: "0 20px", overflowY: "auto", flex: 1, minHeight: 0 }}>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: "#8A8580", margin: "4px 0 8px" }}>
            Project team
          </div>

          {isLoading && options.length === 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "16px 0", fontSize: 13, color: "#8A8580" }}>
              <Loader2 size={14} className="animate-spin" /> Loading staff…
            </div>
          ) : options.length === 0 ? (
            <div
              style={{
                padding: "12px", borderRadius: 8, fontSize: 13, lineHeight: 1.5, color: "#D4D0CB",
                background: "rgba(255, 166, 77, 0.08)", border: "1px solid rgba(255, 166, 77, 0.2)",
              }}
            >
              This project has no active team members yet. Add team members to the project first, then assign this task.
            </div>
          ) : (
            <div role="radiogroup" aria-label="Team member" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {options.map((o) => {
                const isCurrent = o.id === currentAssigneeId;
                const isSelected = o.id === selectedId;
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => { setSelectedId(o.id); if (error) setError(null); }}
                    disabled={assignMut.isPending}
                    style={{
                      display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left",
                      padding: "8px 10px", borderRadius: 8, cursor: "pointer", color: "#EEEEEE",
                      background: isSelected ? "rgba(47, 117, 86, 0.22)" : "transparent",
                      border: isSelected ? "1px solid rgba(111, 220, 149, 0.55)" : "1px solid rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    <span
                      style={{
                        width: 28, height: 28, borderRadius: "50%", flexShrink: 0, fontSize: 11, fontWeight: 600,
                        display: "flex", alignItems: "center", justifyContent: "center",
                        background: o.avatarColor || "#2F7556", color: "#fff",
                      }}
                    >
                      {initialsOf(o)}
                    </span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.name}</span>
                      {o.designation && (
                        <span style={{ display: "block", fontSize: 11, color: "#8A8580", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.designation}</span>
                      )}
                    </span>
                    {isCurrent && (
                      <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 999, color: "#8FC0FF", border: "1px solid rgba(143, 192, 255, 0.35)" }}>
                        Current
                      </span>
                    )}
                    {isSelected && <Check size={15} color="#6FDC95" />}
                  </button>
                );
              })}
            </div>
          )}

          {error && (
            <div role="alert" style={{ marginTop: 10, display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, color: "#FF9A8F" }}>
              <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          <p style={{ margin: "12px 0 0", fontSize: 11, lineHeight: 1.5, color: "#8A8580" }}>
            Only the assignee changes. The task&apos;s status, due date, progress and milestone stay as they are, and nothing is started.
          </p>
        </div>

        {/* Footer */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, padding: "16px 20px", marginTop: 8, borderTop: "1px solid rgba(255, 255, 255, 0.08)" }}>
          <button
            type="button"
            onClick={onClose}
            disabled={assignMut.isPending}
            style={{
              padding: "8px 16px", borderRadius: 8, background: "transparent", color: "#CFCAC4",
              border: "1px solid rgba(255, 255, 255, 0.16)", fontSize: 13, fontWeight: 500, cursor: "pointer",
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canSubmit}
            style={{
              padding: "8px 18px", borderRadius: 8, border: "none", color: "#fff", fontSize: 13, fontWeight: 600,
              background: canSubmit ? "#2F7556" : "rgba(47, 117, 86, 0.35)",
              cursor: canSubmit ? "pointer" : "not-allowed",
              display: "flex", alignItems: "center", gap: 6,
            }}
          >
            {assignMut.isPending && <Loader2 size={14} className="animate-spin" />}
            <span>{isReassign ? "Reassign" : "Assign"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
