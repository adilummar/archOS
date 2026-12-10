"use client";

import React, { useState, useEffect } from "react";
import { X, Check, FileText, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { useUpdateProject } from "@/hooks/useProjects";
import { useProjectStore } from "@/lib/store/project.store";
import type { Project } from "@/lib/store/types";

interface EditProjectBriefModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project;
}

export function getInitialBriefDescription(project?: Project | null): string {
  if (!project) return "";
  if (project.description && project.description.trim()) {
    return project.description.trim();
  }
  return "";
}

export function getInitialKeyConstraints(project?: Project | null): string {
  if (!project) return "";
  if (project.keyConstraints && project.keyConstraints.trim()) {
    return project.keyConstraints.trim();
  }
  return "";
}

export function EditProjectBriefModal({
  isOpen,
  onClose,
  project,
}: EditProjectBriefModalProps) {
  const updateProjectMutation = useUpdateProject(project.firmId);
  const updateProjectInStore = useProjectStore((s) => s.updateProject);

  const [description, setDescription] = useState(() => getInitialBriefDescription(project));
  const [keyConstraints, setKeyConstraints] = useState(() => getInitialKeyConstraints(project));
  const [error, setError] = useState<string | null>(null);

  // Pre-populate fields when opening modal or when project data changes
  useEffect(() => {
    if (isOpen && project) {
      setDescription(getInitialBriefDescription(project));
      setKeyConstraints(getInitialKeyConstraints(project));
      setError(null);
    }
  }, [
    isOpen,
    project?.id,
    project?.name,
    project?.description,
    project?.keyConstraints,
    project?.projectValue,
  ]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      const patchData = {
        description: description.trim(),
        keyConstraints: keyConstraints.trim(),
      };

      await updateProjectMutation.mutateAsync({
        projectId: project.id,
        data: patchData,
      });

      // Synchronize in local store for instant reactive update
      updateProjectInStore(project.id, {
        description: description.trim() || undefined,
        keyConstraints: keyConstraints.trim() || undefined,
      });

      toast("Project brief updated successfully", "success");
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to update project brief. Please try again.";
      setError(msg);
    }
  };

  const isSaving = updateProjectMutation.isPending;

  return (
    <div className="m-dialog"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: "rgba(0, 0, 0, 0.65)",
        backdropFilter: "blur(4px)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        fontFamily: "var(--font-sans)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        className="pw-modal"
        style={{
          background: "linear-gradient(160deg, #3C3936 0%, #2B2927 100%)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: 12,
          width: "100%",
          maxWidth: 620,
          boxShadow: "0 20px 40px rgba(0, 0, 0, 0.7)",
          overflow: "hidden",
          padding: 0,
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "18px 22px",
            borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                backgroundColor: "rgba(111, 220, 149, 0.15)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#6FDC95",
              }}
            >
              <FileText size={16} />
            </div>
            <div>
              <h2
                style={{
                  fontSize: 15,
                  fontWeight: 500,
                  color: "#FFFFFF",
                  margin: 0,
                }}
              >
                Edit Project Brief
              </h2>
              <p
                style={{
                  fontSize: 12,
                  color: "#CFCAC4",
                  margin: 0,
                }}
              >
                Update project vision, design intent, and key constraints
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            style={{
              background: "none",
              border: "none",
              color: "#9E9891",
              cursor: isSaving ? "not-allowed" : "pointer",
              padding: 4,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} style={{ padding: 22 }}>
          {error && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                backgroundColor: "rgba(255, 107, 94, 0.15)",
                border: "1px solid rgba(255, 107, 94, 0.3)",
                color: "#FF9A8F",
                fontSize: 12,
                padding: "8px 12px",
                borderRadius: 8,
                marginBottom: 16,
              }}
            >
              <AlertCircle size={14} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Project Brief / Description */}
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  fontWeight: 500,
                  textTransform: "uppercase",
                  letterSpacing: "0.07em",
                  color: "#CFCAC4",
                  marginBottom: 6,
                }}
              >
                Project Brief / Description
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={6}
                placeholder="Client vision, site conditions and design intent for the project. Spatial efficiency, environmental context, and functional requirements..."
                disabled={isSaving}
                style={{
                  width: "100%",
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 8,
                  padding: "12px 14px",
                  fontSize: 13,
                  color: "#FFFFFF",
                  outline: "none",
                  boxSizing: "border-box",
                  fontFamily: "inherit",
                  lineHeight: 1.6,
                  resize: "vertical",
                  minHeight: 130,
                  whiteSpace: "pre-wrap",
                }}
              />
            </div>

            {/* Key Constraints */}
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: 11,
                  fontWeight: 500,
                  textTransform: "uppercase",
                  letterSpacing: "0.07em",
                  color: "#CFCAC4",
                  marginBottom: 6,
                }}
              >
                Key Constraints
              </label>
              <textarea
                value={keyConstraints}
                onChange={(e) => setKeyConstraints(e.target.value)}
                rows={4}
                placeholder="Key constraints: Budget target, authority requirements, municipal approvals, site setbacks, and handover timeline..."
                disabled={isSaving}
                style={{
                  width: "100%",
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 8,
                  padding: "12px 14px",
                  fontSize: 13,
                  color: "#FFFFFF",
                  outline: "none",
                  boxSizing: "border-box",
                  fontFamily: "inherit",
                  lineHeight: 1.6,
                  resize: "vertical",
                  minHeight: 95,
                  whiteSpace: "pre-wrap",
                }}
              />
            </div>
          </div>

          {/* Action Buttons */}
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              marginTop: 24,
            }}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              style={{
                backgroundColor: "rgba(255, 255, 255, 0.08)",
                border: "none",
                color: "#F3F1EE",
                borderRadius: 99,
                padding: "8px 18px",
                fontSize: 12,
                fontWeight: 500,
                cursor: isSaving ? "not-allowed" : "pointer",
                transition: "opacity 0.15s ease",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.85")}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isSaving}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                border: "none",
                borderRadius: 99,
                color: "#FFFFFF",
                padding: "8px 20px",
                fontSize: 12,
                fontWeight: 500,
                cursor: isSaving ? "not-allowed" : "pointer",
                opacity: isSaving ? 0.7 : 1,
                transition: "opacity 0.15s ease",
              }}
              onMouseEnter={(e) => {
                if (!isSaving) e.currentTarget.style.opacity = "0.9";
              }}
              onMouseLeave={(e) => {
                if (!isSaving) e.currentTarget.style.opacity = "1";
              }}
            >
              {isSaving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
