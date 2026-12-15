"use client";

import React, { useState } from "react";
import { AlertTriangle, Trash2, Loader2, Ban } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useDeleteProject } from "@/hooks/useProjects";
import { toast } from "@/lib/store/toast.store";
import type { Project } from "@/lib/store/types";

interface DeleteProjectDialogProps {
  project: Project | null;
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  onSwitchToCancel?: () => void;
}

export function DeleteProjectDialog({
  project,
  open,
  onClose,
  onSuccess,
  onSwitchToCancel,
}: DeleteProjectDialogProps) {
  const firm = useAuthStore((s) => s.firm);
  const deleteProjectMut = useDeleteProject(firm?.id || "");
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBlockedByHistory, setIsBlockedByHistory] = useState(false);

  if (!open || !project) return null;

  const isSubmitting = deleteProjectMut.isPending;
  const isNameMatched = confirmName.trim().toLowerCase() === project.name.trim().toLowerCase();

  const handleDelete = async () => {
    if (!isNameMatched) {
      setError(`Please type "${project.name}" to confirm.`);
      return;
    }

    setError(null);
    setIsBlockedByHistory(false);

    try {
      await deleteProjectMut.mutateAsync(project.id);
      toast(`Project "${project.name}" was permanently deleted`, "default");
      onSuccess?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to delete project.";
      // Check for foreign key or dependency constraint failure
      const isDependencyConstraint =
        msg.toLowerCase().includes("foreign") ||
        msg.toLowerCase().includes("constraint") ||
        msg.toLowerCase().includes("relation") ||
        msg.toLowerCase().includes("activitylog") ||
        msg.toLowerCase().includes("dependency");

      if (isDependencyConstraint) {
        setIsBlockedByHistory(true);
        setError(
          "This project cannot be permanently deleted because it has linked audit history, activity records, or dependent data. ARCH OS preserves historical records to maintain compliance integrity. Cancellation is the recommended safe alternative."
        );
      } else {
        setError(msg);
      }
    }
  };

  return (
    <div className="m-dialog"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(0, 0, 0, 0.78)",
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
        aria-labelledby="delete-dialog-title"
        style={{
          width: "100%",
          maxWidth: "500px",
          background: "#121212",
          border: "1px solid rgba(255, 75, 75, 0.4)",
          borderRadius: "12px",
          boxShadow: "0 24px 48px rgba(0, 0, 0, 0.7)",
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
              background: "rgba(255, 75, 75, 0.15)",
              border: "1px solid rgba(255, 75, 75, 0.3)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#FF6B6B",
              flexShrink: 0,
            }}
          >
            <Trash2 size={20} />
          </div>
          <div>
            <h2
              id="delete-dialog-title"
              style={{
                margin: 0,
                fontSize: "17px",
                fontWeight: 600,
                color: "#F3F1EE",
                letterSpacing: "-0.01em",
              }}
            >
              Permanently Delete Project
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

        {/* Warning Note */}
        <div
          style={{
            background: "rgba(255, 75, 75, 0.08)",
            border: "1px solid rgba(255, 75, 75, 0.2)",
            borderRadius: "8px",
            padding: "12px 14px",
            fontSize: "12px",
            lineHeight: "1.5",
            color: "#FFB0B0",
            marginBottom: "16px",
            display: "flex",
            gap: "10px",
            alignItems: "flex-start",
          }}
        >
          <AlertTriangle size={16} color="#FF6B6B" style={{ flexShrink: 0, marginTop: "2px" }} />
          <div>
            <strong>Irreversible Action:</strong> Deletion removes this project record. ARCH OS enforces protected foreign key dependencies and never silently cascades data destruction across activity logs or linked financial trails.
          </div>
        </div>

        {/* Dependency Blocker Card if encountered */}
        {isBlockedByHistory ? (
          <div
            style={{
              background: "rgba(255, 175, 50, 0.1)",
              border: "1px solid rgba(255, 175, 50, 0.3)",
              borderRadius: "8px",
              padding: "14px",
              marginBottom: "20px",
            }}
          >
            <div style={{ color: "#FFD07A", fontSize: "13px", fontWeight: 600, marginBottom: "4px" }}>
              Deletion Blocked by Protected History
            </div>
            <p style={{ fontSize: "12px", color: "#E0D8D0", margin: "0 0 12px", lineHeight: "1.4" }}>
              {error}
            </p>
            {onSwitchToCancel && (
              <button
                type="button"
                onClick={onSwitchToCancel}
                style={{
                  background: "rgba(255, 107, 94, 0.2)",
                  border: "1px solid rgba(255, 107, 94, 0.4)",
                  color: "#FF9A8F",
                  padding: "8px 14px",
                  borderRadius: "6px",
                  fontSize: "12px",
                  fontWeight: 500,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <Ban size={13} /> Switch to Cancel Project
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Error banner if generic */}
            {error && (
              <div
                style={{
                  background: "rgba(255, 75, 75, 0.12)",
                  border: "1px solid rgba(255, 75, 75, 0.25)",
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

            {/* Type project name to confirm */}
            <div style={{ marginBottom: "20px" }}>
              <label
                htmlFor="delete-confirm-name"
                style={{
                  display: "block",
                  fontSize: "12px",
                  fontWeight: 500,
                  color: "#CFCAC4",
                  marginBottom: "6px",
                }}
              >
                Type <strong style={{ color: "#FFFFFF" }}>{project.name}</strong> to confirm:
              </label>
              <input
                id="delete-confirm-name"
                type="text"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={project.name}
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
                  boxSizing: "border-box",
                }}
              />
            </div>
          </>
        )}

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
            {isBlockedByHistory ? "Close" : "Keep Project"}
          </button>
          {!isBlockedByHistory && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={!isNameMatched || isSubmitting}
              style={{
                background: !isNameMatched || isSubmitting ? "rgba(255, 75, 75, 0.2)" : "#B22222",
                border: "none",
                color: !isNameMatched || isSubmitting ? "#8A8580" : "#FFFFFF",
                padding: "8px 18px",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: 500,
                cursor: !isNameMatched || isSubmitting ? "not-allowed" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: "8px",
                transition: "all 150ms ease",
              }}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Deleting...
                </>
              ) : (
                "Permanently Delete Project"
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
