"use client";

import React, { useState } from "react";
import { AlertTriangle, Trash2, Loader2, Ban, Archive } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useDeleteTask } from "@/hooks/useTasks";
import { toast } from "@/lib/store/toast.store";
import type { Task } from "@/lib/store/types";

interface DeleteTaskDialogProps {
  task: Task | null;
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  onSwitchToCancel?: () => void;
  onSwitchToArchive?: () => void;
}

export function DeleteTaskDialog({
  task,
  open,
  onClose,
  onSuccess,
  onSwitchToCancel,
  onSwitchToArchive,
}: DeleteTaskDialogProps) {
  const firm = useAuthStore((s) => s.firm);
  const user = useAuthStore((s) => s.user);
  const deleteTaskMut = useDeleteTask(firm?.id || "", user?.id || "");
  const [error, setError] = useState<string | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);

  if (!open || !task) return null;

  const isSubmitting = deleteTaskMut.isPending;

  const handleDelete = async () => {
    setError(null);
    setIsBlocked(false);

    try {
      await deleteTaskMut.mutateAsync({ taskId: task.id, mode: "hard" });
      toast(`Task "${task.title}" deleted`, "default");
      onSuccess?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to delete task.";
      setError(msg);
      setIsBlocked(true);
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
        aria-labelledby="delete-task-title"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !isSubmitting) { e.preventDefault(); onClose(); }
        }}
        style={{
          width: "100%",
          maxWidth: "480px",
          background: "#121212",
          border: "1px solid rgba(255, 107, 94, 0.4)",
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
              background: "rgba(255, 107, 94, 0.15)",
              border: "1px solid rgba(255, 107, 94, 0.3)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#FF9A8F",
              flexShrink: 0,
            }}
          >
            <Trash2 size={20} />
          </div>
          <div>
            <h2
              id="delete-task-title"
              style={{
                margin: 0,
                fontSize: "17px",
                fontWeight: 600,
                color: "#F3F1EE",
                letterSpacing: "-0.01em",
              }}
            >
              Delete Task
            </h2>
            <p
              style={{
                margin: "3px 0 0",
                fontSize: "12px",
                color: "#8A8580",
              }}
            >
              Permanently remove &quot;{task.title}&quot;
            </p>
          </div>
        </div>

        {/* Warning / Dependency Blocker */}
        {isBlocked ? (
          <div
            style={{
              background: "rgba(255, 107, 94, 0.1)",
              border: "1px solid rgba(255, 107, 94, 0.35)",
              borderRadius: "8px",
              padding: "14px",
              marginBottom: "20px",
              fontSize: "13px",
              lineHeight: "1.5",
              color: "#F3F1EE",
            }}
          >
            <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
              <AlertTriangle size={18} color="#FF9A8F" style={{ flexShrink: 0, marginTop: "2px" }} />
              <div>
                <div style={{ fontWeight: 600, color: "#FF9A8F", marginBottom: "4px" }}>
                  Permanent Deletion Blocked
                </div>
                <div style={{ color: "#D4D0CB", fontSize: "12px", marginBottom: "12px" }}>
                  {error || "This task cannot be deleted because it has recorded history, time segments, reviews, or active assignment."}
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {onSwitchToCancel && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSwitchToCancel();
                      }}
                      style={{
                        padding: "6px 12px",
                        borderRadius: "6px",
                        background: "rgba(255, 166, 77, 0.18)",
                        border: "1px solid rgba(255, 166, 77, 0.4)",
                        color: "#FFC38A",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      <Ban size={13} />
                      <span>Cancel Task Instead</span>
                    </button>
                  )}
                  {onSwitchToArchive && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSwitchToArchive();
                      }}
                      style={{
                        padding: "6px 12px",
                        borderRadius: "6px",
                        background: "rgba(255, 255, 255, 0.08)",
                        border: "1px solid rgba(255, 255, 255, 0.2)",
                        color: "#CFCAC4",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      <Archive size={13} />
                      <span>Archive Task</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              background: "rgba(255, 107, 94, 0.08)",
              border: "1px solid rgba(255, 107, 94, 0.25)",
              borderRadius: "8px",
              padding: "14px",
              marginBottom: "20px",
              fontSize: "13px",
              lineHeight: "1.5",
              color: "#D4D0CB",
            }}
          >
            <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
              <AlertTriangle size={18} color="#FF9A8F" style={{ flexShrink: 0, marginTop: "2px" }} />
              <div>
                Are you sure you want to permanently delete this task?
                This action cannot be undone. Any subtasks defined for this item will also be removed.
              </div>
            </div>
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
          {!isBlocked && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={isSubmitting}
              style={{
                padding: "8px 18px",
                borderRadius: "8px",
                background: "#FF6B5E",
                border: "none",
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
              <span>Permanently Delete</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
