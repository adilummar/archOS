"use client";

import React, { useState } from "react";
import { AlertTriangle, Ban, Loader2 } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useCancelTask } from "@/hooks/useTasks";
import { toast } from "@/lib/store/toast.store";
import type { Task } from "@/lib/store/types";

interface CancelTaskDialogProps {
  task: Task | null;
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function CancelTaskDialog({
  task,
  open,
  onClose,
  onSuccess,
}: CancelTaskDialogProps) {
  const firm = useAuthStore((s) => s.firm);
  const cancelTaskMut = useCancelTask(firm?.id || "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open || !task) return null;

  const isReasonValid = reason.trim().length >= 3;
  const isSubmitting = cancelTaskMut.isPending;

  const handleConfirm = async () => {
    if (!isReasonValid) {
      setError("Please provide a cancellation reason (minimum 3 characters).");
      return;
    }

    setError(null);
    try {
      await cancelTaskMut.mutateAsync({
        taskId: task.id,
        reason: reason.trim(),
      });
      toast(`Task "${task.title}" has been cancelled`, "default");
      onSuccess?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to cancel task. Please try again.";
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
        aria-labelledby="cancel-task-title"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !isSubmitting) { e.preventDefault(); onClose(); }
        }}
        style={{
          width: "100%",
          maxWidth: "480px",
          background: "#121212",
          border: "1px solid rgba(255, 107, 94, 0.35)",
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
            <Ban size={20} />
          </div>
          <div>
            <h2
              id="cancel-task-title"
              style={{
                margin: 0,
                fontSize: "17px",
                fontWeight: 600,
                color: "#F3F1EE",
                letterSpacing: "-0.01em",
              }}
            >
              Cancel Task
            </h2>
            <p
              style={{
                margin: "3px 0 0",
                fontSize: "12px",
                color: "#8A8580",
              }}
            >
              Safely discontinue &quot;{task.title}&quot; from active execution
            </p>
          </div>
        </div>

        {/* Informational Warning */}
        <div
          style={{
            background: "rgba(255, 166, 77, 0.08)",
            border: "1px solid rgba(255, 166, 77, 0.2)",
            borderRadius: "8px",
            padding: "12px",
            marginBottom: "16px",
            fontSize: "13px",
            lineHeight: "1.5",
            color: "#D4D0CB",
          }}
        >
          <div style={{ display: "flex", gap: "8px", alignItems: "flex-start" }}>
            <AlertTriangle size={16} color="#FFC38A" style={{ flexShrink: 0, marginTop: "2px" }} />
            <div>
              Cancelling this task will immediately stop any active team member work timer and remove the task from active work queues.
              Task assignments, revision notes, and historical time logs will be preserved.
            </div>
          </div>
        </div>

        {/* Reason Input */}
        <div style={{ marginBottom: "20px" }}>
          <label
            htmlFor="cancellation-reason"
            style={{
              display: "block",
              fontSize: "12px",
              fontWeight: 500,
              color: "#CFCAC4",
              marginBottom: "6px",
              letterSpacing: "0.02em",
              textTransform: "uppercase",
            }}
          >
            Reason for Cancellation <span style={{ color: "#FF9A8F" }}>*</span>
          </label>
          <textarea
            id="cancellation-reason"
            rows={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g., Client requested scope variation, superseded by architectural revision..."
            disabled={isSubmitting}
            style={{
              width: "100%",
              padding: "10px 12px",
              background: "#080808",
              border: error ? "1px solid #FF9A8F" : "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: "8px",
              color: "#FFFFFF",
              fontSize: "13px",
              lineHeight: "1.4",
              resize: "vertical",
              outline: "none",
              boxSizing: "border-box",
            }}
          />
          {error && (
            <div
              style={{
                marginTop: "6px",
                fontSize: "12px",
                color: "#FF9A8F",
                display: "flex",
                alignItems: "center",
                gap: "4px",
              }}
            >
              <AlertTriangle size={13} />
              <span>{error}</span>
            </div>
          )}
        </div>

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
            onClick={handleConfirm}
            disabled={isSubmitting || !isReasonValid}
            style={{
              padding: "8px 18px",
              borderRadius: "8px",
              background: isReasonValid && !isSubmitting ? "#FF6B5E" : "rgba(255, 107, 94, 0.3)",
              border: "none",
              color: "#FFFFFF",
              fontSize: "13px",
              fontWeight: 600,
              cursor: isReasonValid && !isSubmitting ? "pointer" : "not-allowed",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {isSubmitting && <Loader2 size={14} className="animate-spin" />}
            <span>Confirm Cancellation</span>
          </button>
        </div>
      </div>
    </div>
  );
}
