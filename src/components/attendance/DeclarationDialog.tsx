"use client";

import { useState } from "react";
import { Clock, Send, X, AlertCircle } from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/lib/store/toast.store";

interface DeclarationDialogProps {
  session: {
    id: string;
    taskTitle?: string;
    startedAt: string;
  };
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function DeclarationDialog({
  session,
  isOpen,
  onClose,
  onSuccess,
}: DeclarationDialogProps) {
  const [declaredEndedAt, setDeclaredEndedAt] = useState("");
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const nonWhitespaceLength = reason.replace(/\s/g, "").length;
  const isReasonValid = nonWhitespaceLength >= 10;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!declaredEndedAt) {
      setErrorMsg("Please select when you finished working.");
      return;
    }

    if (!isReasonValid) {
      setErrorMsg("Declaration reason must contain at least 10 non-whitespace characters.");
      return;
    }

    setIsSubmitting(true);
    try {
      await api.post(`/api/v1/work-sessions/${session.id}/declare`, {
        declaredEndedAt: new Date(declaredEndedAt).toISOString(),
        reason: reason.trim(),
      });

      toast("End-time declaration submitted for review.", "success");
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error("Declaration submission error:", err);
      setErrorMsg(err.message || "Failed to submit declaration");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="m-dialog"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(0, 0, 0, 0.75)",
        backdropFilter: "blur(4px)",
        display: "grid",
        placeItems: "center",
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 480,
          background: "#161615",
          border: "1px solid #2B2B2B",
          borderRadius: 14,
          boxShadow: "0 24px 48px rgba(0, 0, 0, 0.8)",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 20px",
            borderBottom: "1px solid #2B2B2B",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Clock size={16} color="#FFA64D" />
            <span style={{ fontSize: 15, fontWeight: 600, color: "#FFFFFF" }}>
              Declare Work Session End Time
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: "none", border: 0, color: "#8A8580", cursor: "pointer", padding: 4 }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Content Form */}
        <form onSubmit={handleSubmit} style={{ padding: "20px", display: "flex", flexDirection: "column", gap: 16 }}>
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 8,
              background: "rgba(255, 166, 77, 0.06)",
              border: "1px solid rgba(255, 166, 77, 0.2)",
              fontSize: 12,
              color: "#FFA64D",
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
            }}
          >
            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              This session was left open. Submitting a declaration does not immediately credit work time. Your Team Lead or Admin must review and approve it.
            </span>
          </div>

          <div style={{ fontSize: 13, color: "#8A8580" }}>
            Task: <strong style={{ color: "#FFFFFF" }}>{session.taskTitle || "Task"}</strong>
            <br />
            Started at: {new Date(session.startedAt).toLocaleString()}
          </div>

          {errorMsg && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 8,
                background: "rgba(255, 107, 94, 0.1)",
                border: "1px solid rgba(255, 107, 94, 0.25)",
                color: "#FF6B5E",
                fontSize: 12,
              }}
            >
              {errorMsg}
            </div>
          )}

          {/* Declared End Time */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: "#CFCAC4" }}>
              When did you finish working? *
            </label>
            <input
              type="datetime-local"
              value={declaredEndedAt}
              onChange={(e) => setDeclaredEndedAt(e.target.value)}
              required
              style={{
                padding: "9px 12px",
                borderRadius: 8,
                background: "#0B0B0B",
                border: "1px solid #333333",
                color: "#FFFFFF",
                fontSize: 13,
                outline: "none",
              }}
            />
          </div>

          {/* Reason */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <label style={{ fontWeight: 500, color: "#CFCAC4" }}>
                Reason for missed stop * (min. 10 chars)
              </label>
              <span style={{ color: isReasonValid ? "#6FDC95" : "#FF6B5E" }}>
                {nonWhitespaceLength} / 10 non-whitespace
              </span>
            </div>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Stepped away to site inspection and forgot to pause timer..."
              required
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "#0B0B0B",
                border: `1px solid ${isReasonValid || nonWhitespaceLength === 0 ? "#333333" : "#FF6B5E"}`,
                color: "#FFFFFF",
                fontSize: 13,
                outline: "none",
                resize: "vertical",
              }}
            />
          </div>

          {/* Actions */}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 8 }}>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              style={{
                padding: "8px 14px",
                borderRadius: 8,
                background: "transparent",
                color: "#8A8580",
                border: "1px solid #333333",
                fontSize: 13,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !isReasonValid || !declaredEndedAt}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 18px",
                borderRadius: 8,
                background: isReasonValid && declaredEndedAt ? "#FFA64D" : "#2B2B2B",
                color: isReasonValid && declaredEndedAt ? "#0B0B0B" : "#8A8580",
                border: 0,
                fontSize: 13,
                fontWeight: 600,
                cursor: isReasonValid && declaredEndedAt && !isSubmitting ? "pointer" : "not-allowed",
              }}
            >
              <Send size={14} />
              {isSubmitting ? "Submitting..." : "Submit Declaration"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
