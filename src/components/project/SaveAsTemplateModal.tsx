"use client";

import React, { useState } from "react";
import { X, Check, Bookmark, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { useScopeEditor } from "@/hooks/useScopeEditor";

interface SaveAsTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  firmId: string;
  projectName: string;
  defaultDescription?: string;
  defaultFeeStructure?: string;
}

export function SaveAsTemplateModal({
  isOpen,
  onClose,
  projectId,
  firmId,
  projectName,
  defaultDescription = "",
  defaultFeeStructure = "per_stage",
}: SaveAsTemplateModalProps) {
  const { saveAsTemplate } = useScopeEditor(projectId, firmId);

  const [templateName, setTemplateName] = useState(`${projectName} Master Template`);
  const [description, setDescription] = useState(defaultDescription);
  const [feeStructure, setFeeStructure] = useState(defaultFeeStructure);
  const [fileRequestWindowDays, setFileRequestWindowDays] = useState(7);
  const [isDefault, setIsDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateName.trim()) {
      setError("Template name is required.");
      return;
    }

    setError(null);
    try {
      const created = await saveAsTemplate.mutateAsync({
        templateName: templateName.trim(),
        description: description.trim() || undefined,
        feeStructure,
        defaultFileRequestWindowDays: Number(fileRequestWindowDays) || 7,
        isDefault,
      });

      toast(`Master template "${created.name}" created successfully`, "success");
      onClose();
    } catch (err: any) {
      const msg = err?.message || "Failed to save project as template";
      setError(msg);
    }
  };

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
        if (e.target === e.currentTarget && !saveAsTemplate.isPending) onClose();
      }}
    >
      <div
        className="t"
        style={{
          background: "linear-gradient(160deg, #3C3936 0%, #2B2927 100%)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: "12px",
          width: "100%",
          maxWidth: 480,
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
              <Bookmark size={16} />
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
                Save Scope as Master Template
              </h2>
              <p
                style={{
                  fontSize: 12,
                  color: "#CFCAC4",
                  margin: 0,
                }}
              >
                Create a reusable firm-scoped blueprint from this project
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saveAsTemplate.isPending}
            style={{
              background: "none",
              border: "none",
              color: "#9E9891",
              cursor: "pointer",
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
                Template Name *
              </label>
              <input
                type="text"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="e.g. Standard 4-Stage Residential"
                required
                disabled={saveAsTemplate.isPending}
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
                Description
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="Brief description of this master template..."
                disabled={saveAsTemplate.isPending}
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
                  resize: "vertical",
                  fontFamily: "var(--font-sans)",
                }}
              />
            </div>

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
                  Fee Structure
                </label>
                <select
                  value={feeStructure}
                  onChange={(e) => setFeeStructure(e.target.value)}
                  disabled={saveAsTemplate.isPending}
                  style={{
                    width: "100%",
                    backgroundColor: "rgba(0, 0, 0, 0.35)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 8,
                    padding: "9px 10px",
                    fontSize: 13,
                    color: "#FFFFFF",
                    outline: "none",
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <option value="per_stage" style={{ background: "#242321" }}>Per Stage</option>
                  <option value="lump_sum" style={{ background: "#242321" }}>Lump Sum</option>
                  <option value="percentage" style={{ background: "#242321" }}>Percentage</option>
                </select>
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
                  File Request (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={fileRequestWindowDays}
                  onChange={(e) => setFileRequestWindowDays(Number(e.target.value))}
                  disabled={saveAsTemplate.isPending}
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

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                marginTop: 4,
              }}
            >
              <input
                type="checkbox"
                id="isDefaultTemplate"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                disabled={saveAsTemplate.isPending}
                style={{
                  accentColor: "#6FDC95",
                  width: 15,
                  height: 15,
                  cursor: "pointer",
                }}
              />
              <label
                htmlFor="isDefaultTemplate"
                style={{
                  fontSize: 12,
                  color: "#CFCAC4",
                  cursor: "pointer",
                }}
              >
                Set as firm default template for new projects
              </label>
            </div>

            <div
              style={{
                backgroundColor: "rgba(111, 220, 149, 0.1)",
                border: "1px solid rgba(111, 220, 149, 0.25)",
                borderRadius: 8,
                padding: "10px 12px",
                fontSize: 12,
                color: "#9FE8B5",
                lineHeight: 1.5,
              }}
            >
              <strong>Sanitization guarantee:</strong> Project assignments, runtime statuses, time segments, and review history will be stripped. Only stage structure, tasks, and reusable subtasks will be saved.
            </div>
          </div>

          {/* Action buttons */}
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              marginTop: 22,
            }}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={saveAsTemplate.isPending}
              style={{
                backgroundColor: "rgba(255, 255, 255, 0.08)",
                border: "none",
                color: "#F3F1EE",
                borderRadius: 99,
                padding: "8px 18px",
                fontSize: 12,
                fontWeight: 500,
                cursor: saveAsTemplate.isPending ? "not-allowed" : "pointer",
                transition: "opacity 0.15s ease",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.85")}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveAsTemplate.isPending}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                backgroundColor: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                background: "linear-gradient(160deg, #2F7556 0%, #25563F 100%)",
                border: "none",
                borderRadius: 99,
                color: "#FFFFFF",
                padding: "8px 20px",
                fontSize: 12,
                fontWeight: 500,
                cursor: saveAsTemplate.isPending ? "not-allowed" : "pointer",
                opacity: saveAsTemplate.isPending ? 0.7 : 1,
                transition: "opacity 0.15s ease",
              }}
              onMouseEnter={(e) => {
                if (!saveAsTemplate.isPending) e.currentTarget.style.opacity = "0.9";
              }}
              onMouseLeave={(e) => {
                if (!saveAsTemplate.isPending) e.currentTarget.style.opacity = "1";
              }}
            >
              {saveAsTemplate.isPending ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check size={14} />
                  <span>Save as Template</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
