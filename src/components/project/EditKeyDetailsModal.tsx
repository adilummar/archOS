"use client";

import React, { useState, useEffect } from "react";
import { X, Check, FileText, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { useCategories } from "@/hooks/useCategories";
import { useUpdateProject } from "@/hooks/useProjects";
import { useProjectStore } from "@/lib/store/project.store";
import type { Project } from "@/lib/store/types";

interface EditKeyDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project;
}

export function EditKeyDetailsModal({
  isOpen,
  onClose,
  project,
}: EditKeyDetailsModalProps) {
  const { data: allCategories = [], isLoading: isLoadingCategories } = useCategories(
    project.firmId,
    { includeInactive: true }
  );
  const updateProjectMutation = useUpdateProject(project.firmId);
  const updateProjectInStore = useProjectStore((s) => s.updateProject);

  const [clientName, setClientName] = useState("");
  const [location, setLocation] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [plotArea, setPlotArea] = useState("");
  const [projectArea, setProjectArea] = useState("");
  const [startDate, setStartDate] = useState("");
  const [expectedEndDate, setExpectedEndDate] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Helper to safely format ISO/Date strings to YYYY-MM-DD
  const toDateInputString = (val?: string | Date | null): string => {
    if (!val) return "";
    try {
      const d = typeof val === "string" ? new Date(val) : val;
      if (isNaN(d.getTime())) return "";
      return d.toISOString().slice(0, 10);
    } catch {
      return "";
    }
  };

  // Prepopulate state when modal opens or project changes
  useEffect(() => {
    if (isOpen && project) {
      setClientName(project.clientName || "");
      setLocation(project.location || "");
      setCategoryId(
        project.categoryId ??
          (typeof project.category === "object" && project.category ? project.category.id : "")
      );
      setPlotArea(project.plotArea || (project as any).builtUpArea || "");
      setProjectArea(project.projectArea || "");
      setStartDate(toDateInputString(project.startDate));
      setExpectedEndDate(toDateInputString(project.expectedEndDate));
      setError(null);
    }
  }, [isOpen, project]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!clientName.trim()) {
      setError("Client name is required.");
      return;
    }

    if (startDate && expectedEndDate && expectedEndDate < startDate) {
      setError("Target handover date cannot precede the start date.");
      return;
    }

    setError(null);
    try {
      const patchData = {
        clientName: clientName.trim(),
        location: location.trim(),
        categoryId: categoryId || null,
        plotArea: plotArea.trim(),
        projectArea: projectArea.trim(),
        startDate: startDate || null,
        expectedEndDate: expectedEndDate || null,
      };

      await updateProjectMutation.mutateAsync({
        projectId: project.id,
        data: patchData,
      });

      // Synchronize in local store for instant UI reactivity
      updateProjectInStore(project.id, {
        clientName: clientName.trim(),
        location: location.trim(),
        categoryId: categoryId || undefined,
        plotArea: plotArea.trim() || undefined,
        projectArea: projectArea.trim() || undefined,
        startDate: startDate ? new Date(startDate).toISOString() : undefined,
        expectedEndDate: expectedEndDate ? new Date(expectedEndDate).toISOString() : undefined,
      });

      toast("Key details updated successfully", "success");
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to update project key details. Please try again.";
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
          maxWidth: 520,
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
                Edit Key Details
              </h2>
              <p
                style={{
                  fontSize: 12,
                  color: "#CFCAC4",
                  margin: 0,
                }}
              >
                Update project metadata, location, and milestone schedule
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

          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {/* Client Name */}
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
                Client Name <span style={{ color: "#FF6B5E" }}>*</span>
              </label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g. Dr. Ramesh & Priya"
                required
                disabled={isSaving}
                style={{
                  width: "100%",
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 8,
                  padding: "9px 12px",
                  fontSize: 13,
                  color: "#FFFFFF",
                  outline: "none",
                  boxSizing: "border-box",
                  fontFamily: "var(--font-sans)",
                }}
              />
            </div>

            {/* Project Location */}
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
                Project Location
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Whitefield, Bengaluru"
                disabled={isSaving}
                style={{
                  width: "100%",
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 8,
                  padding: "9px 12px",
                  fontSize: 13,
                  color: "#FFFFFF",
                  outline: "none",
                  boxSizing: "border-box",
                  fontFamily: "var(--font-sans)",
                }}
              />
            </div>

            {/* Project Category */}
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
                Project Type / Category
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                disabled={isSaving || isLoadingCategories}
                style={{
                  width: "100%",
                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  borderRadius: 8,
                  padding: "9px 10px",
                  fontSize: 13,
                  color: "#FFFFFF",
                  outline: "none",
                  boxSizing: "border-box",
                  fontFamily: "var(--font-sans)",
                }}
              >
                <option value="" style={{ background: "#242321" }}>
                  Select a category
                </option>
                {allCategories.map((c) => (
                  <option key={c.id} value={c.id} style={{ background: "#242321" }}>
                    {c.name}
                    {!c.isActive ? " (Inactive)" : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* Plot Area & Project Area Row */}
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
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
                  Plot Area
                </label>
                <input
                  type="text"
                  value={plotArea}
                  onChange={(e) => setPlotArea(e.target.value)}
                  placeholder="e.g. 4,200 sq.ft"
                  disabled={isSaving}
                  style={{
                    width: "100%",
                    backgroundColor: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 8,
                    padding: "9px 12px",
                    fontSize: 13,
                    color: "#FFFFFF",
                    outline: "none",
                    boxSizing: "border-box",
                    fontFamily: "var(--font-sans)",
                  }}
                />
              </div>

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
                  Project Area
                </label>
                <input
                  type="text"
                  value={projectArea}
                  onChange={(e) => setProjectArea(e.target.value)}
                  placeholder="e.g. 3,500 sq.ft"
                  disabled={isSaving}
                  style={{
                    width: "100%",
                    backgroundColor: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 8,
                    padding: "9px 12px",
                    fontSize: 13,
                    color: "#FFFFFF",
                    outline: "none",
                    boxSizing: "border-box",
                    fontFamily: "var(--font-sans)",
                  }}
                />
              </div>
            </div>

            {/* Start Date & Target Handover Date Row */}
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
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
                  Start Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  disabled={isSaving}
                  style={{
                    width: "100%",
                    backgroundColor: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 8,
                    padding: "9px 12px",
                    fontSize: 13,
                    color: "#FFFFFF",
                    outline: "none",
                    boxSizing: "border-box",
                    fontFamily: "var(--font-sans)",
                    colorScheme: "dark",
                  }}
                />
              </div>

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
                  Target Handover Date
                </label>
                <input
                  type="date"
                  value={expectedEndDate}
                  onChange={(e) => setExpectedEndDate(e.target.value)}
                  disabled={isSaving}
                  style={{
                    width: "100%",
                    backgroundColor: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 8,
                    padding: "9px 12px",
                    fontSize: 13,
                    color: "#FFFFFF",
                    outline: "none",
                    boxSizing: "border-box",
                    fontFamily: "var(--font-sans)",
                    colorScheme: "dark",
                  }}
                />
              </div>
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
