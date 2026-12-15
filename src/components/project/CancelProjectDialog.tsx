"use client";

import React, { useState } from "react";
import { AlertTriangle, Ban, Loader2 } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useCancelProject } from "@/hooks/useProjects";
import { toast } from "@/lib/store/toast.store";
import type { Project } from "@/lib/store/types";

interface CancelProjectDialogProps {
  project: Project | null;
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function CancelProjectDialog({
  project,
  open,
  onClose,
  onSuccess,
}: CancelProjectDialogProps) {
  const firm = useAuthStore((s) => s.firm);
  const cancelProjectMut = useCancelProject(firm?.id || "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!open || !project) return null;

  const isReasonValid = reason.trim().length >= 3;
  const isSubmitting = cancelProjectMut.isPending;

  const handleConfirm = async () => {
    if (!isReasonValid) {
      setError("Please provide a cancellation reason (minimum 3 characters).");
      return;
    }

    setError(null);
    try {
      await cancelProjectMut.mutateAsync({
        projectId: project.id,
        reason: reason.trim(),
      });
      toast(`Project "${project.name}" has been cancelled`, "default");
      onSuccess?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to cancel project. Please try again.";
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
        aria-labelledby="cancel-dialog-title"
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
              id="cancel-dialog-title"
              style={{
                margin: 0,
                fontSize: "17px",
                fontWeight: 600,
                color: "#F3F1EE",
                letterSpacing: "-0.01em",
              }}
            >
              Cancel Project
            </h2>
            <p
              style={{
                margin: "3px 0 0",
                fontSize: "12px",
                color: "#8A8580",
              }}
            >
              Project: <span style={{ color: "#FFFFFF", fontWeight: 500 }}>{project.name}</span>
            </p>
          </div>
        </div>

        {/* Informational preservation note */}
        <div
          style={{
            background: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: "8px",
            padding: "12px 14px",
            fontSize: "12px",
            lineHeight: "1.5",
            color: "#CFCAC4",
            marginBottom: "16px",
            display: "flex",
            gap: "10px",
            alignItems: "flex-start",
          }}
        >
          <AlertTriangle size={15} color="#FFC38A" style={{ flexShrink: 0, marginTop: "2px" }} />
          <div>
            <strong>Historical Data Preserved:</strong> Cancellation halts active operations but preserves all project briefs, completed tasks, staff attribution, activity logs, and financial details for historical viewing.
          </div>
        </div>

        {/* Error message */}
        {error && (
          <div
            style={{
              background: "rgba(255, 107, 94, 0.12)",
              border: "1px solid rgba(255, 107, 94, 0.25)",
              color: "#FF9A8F",
              fontSize: "12px",
              padding: "10px 12px",
              borderRadius: "6px",
              marginBottom: "16px",
            }}
          >
            {error}
          </div>
        )}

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
            }}
          >
            Cancellation Reason <span style={{ color: "#FF9A8F" }}>*</span>
          </label>
          <textarea
            id="cancellation-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this project is being cancelled (required)..."
            disabled={isSubmitting}
            style={{
              width: "100%",
              background: "#080808",
              border: "1px solid #2B2B2B",
              borderRadius: "8px",
              padding: "10px 12px",
              color: "#FFFFFF",
              fontSize: "13px",
              fontFamily: "var(--font-sans)",
              outline: "none",
              resize: "vertical",
              boxSizing: "border-box",
            }}
          />
        </div>

        {/* Action Buttons */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            style={{
              background: "transparent",
              border: "1px solid #2B2B2B",
              color: "#8A8580",
              padding: "8px 16px",
              borderRadius: "8px",
              fontSize: "13px",
              fontWeight: 500,
              cursor: isSubmitting ? "not-allowed" : "pointer",
            }}
          >
            Keep Project
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!isReasonValid || isSubmitting}
            style={{
              background: !isReasonValid || isSubmitting ? "rgba(255, 107, 94, 0.2)" : "#B23B3B",
              border: "none",
              color: !isReasonValid || isSubmitting ? "#8A8580" : "#FFFFFF",
              padding: "8px 18px",
              borderRadius: "8px",
              fontSize: "13px",
              fontWeight: 500,
              cursor: !isReasonValid || isSubmitting ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              gap: "8px",
              transition: "all 150ms ease",
            }}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Cancelling...
              </>
            ) : (
              "Confirm Cancellation"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
