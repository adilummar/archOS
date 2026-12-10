"use client";

import React, { useState } from "react";
import { AlertTriangle, Archive, Loader2 } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useDeleteTask } from "@/hooks/useTasks";
import { toast } from "@/lib/store/toast.store";
import type { Task } from "@/lib/store/types";

interface ArchiveTaskDialogProps {
  task: Task | null;
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function ArchiveTaskDialog({
  task,
  open,
  onClose,
  onSuccess,
}: ArchiveTaskDialogProps) {
  const firm = useAuthStore((s) => s.firm);
  const user = useAuthStore((s) => s.user);
  const deleteTaskMut = useDeleteTask(firm?.id || "", user?.id || "");
  const [error, setError] = useState<string | null>(null);

  if (!open || !task) return null;

  const isSubmitting = deleteTaskMut.isPending;

  const handleArchive = async () => {
    setError(null);
    try {
      await deleteTaskMut.mutateAsync({ taskId: task.id, mode: "archive" });
      toast(`Task "${task.title}" has been archived`, "default");
      onSuccess?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to archive task.";
      setError(msg);
    }
  };

  return (
    <div className="m-dialog"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.75)",
        backdropFilter: "blur(4px)",
        padding: "16px",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="archive-task-title"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !isSubmitting) { e.preventDefault(); onClose(); }
        }}
        style={{
          width: "100%",
          maxWidth: "480px",
          background: "#121212",
          border: "1px solid rgba(255, 255, 255, 0.16)",
          borderRadius: "12px",
          boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
          padding: "24px",
          color: "#FFFFFF",
          fontFamily: "var(--font-sans)",
          position: "relative",
          animation: "fadeIn 150ms ease-out",
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
          <div
            style={{
              width: "40px",
              height: "40px",
              borderRadius: "10px",
              background: "rgba(255, 255, 255, 0.08)",
              border: "1px solid rgba(255, 255, 255, 0.15)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#CFCAC4",
              flexShrink: 0,
            }}
          >
            <Archive size={20} />
          </div>
          <div>
            <h2
              id="archive-task-title"
              style={{
                margin: 0,
                fontSize: "17px",
                fontWeight: 600,
                color: "#F3F1EE",
                letterSpacing: "-0.01em",
              }}
            >
              Archive Task
            </h2>
            <p
              style={{
                margin: "3px 0 0",
                fontSize: "12px",
                color: "#8A8580",
              }}
            >
              Safely archive &quot;{task.title}&quot; from active views
            </p>
          </div>
        </div>

        {/* Informational Message */}
        <div
          style={{
            background: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            borderRadius: "8px",
            padding: "14px",
            marginBottom: "20px",
            fontSize: "13px",
            lineHeight: "1.5",
            color: "#D4D0CB",
          }}
        >
          This task will be hidden from the active milestone and project workspace task lists.
          All logged work time, review records, subtasks, and audit history will remain securely preserved.
        </div>

        {error && (
          <div
            style={{
              marginBottom: "16px",
              fontSize: "12px",
              color: "#FF9A8F",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <AlertTriangle size={14} />
            <span>{error}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: "10px",
            borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            paddingTop: "16px",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            style={{
              padding: "8px 16px",
              borderRadius: "8px",
              background: "transparent",
              border: "1px solid rgba(255, 255, 255, 0.16)",
              color: "#CFCAC4",
              fontSize: "13px",
              fontWeight: 500,
              cursor: isSubmitting ? "not-allowed" : "pointer",
            }}
          >
            Keep Task
          </button>
          <button
            type="button"
            onClick={handleArchive}
            disabled={isSubmitting}
            style={{
              padding: "8px 18px",
              borderRadius: "8px",
              background: "rgba(255, 255, 255, 0.14)",
              border: "1px solid rgba(255, 255, 255, 0.25)",
              color: "#FFFFFF",
              fontSize: "13px",
              fontWeight: 600,
              cursor: isSubmitting ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {isSubmitting && <Loader2 size={14} className="animate-spin" />}
            <span>Archive Task</span>
          </button>
        </div>
      </div>
    </div>
  );
}
