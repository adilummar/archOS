"use client";

import { useState } from "react";
import { AlertCircle, Clock, CheckCircle2, X } from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/lib/store/toast.store";

interface AdminSessionResolutionDialogProps {
  session: {
    id: string;
    userId: string;
    userName?: string;
    taskTitle?: string;
    startedAt: string;
    reasons?: string[];
  };
  adminUserId: string;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function AdminSessionResolutionDialog({
  session,
  adminUserId,
  isOpen,
  onClose,
  onSuccess,
}: AdminSessionResolutionDialogProps) {
  const isSelfResolution = session.userId === adminUserId;
  const [adjustedEndedAt, setAdjustedEndedAt] = useState("");
  const [reason, setReason] = useState("");
  const [acknowledgedOverlap, setAcknowledgedOverlap] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const nonWhitespaceLength = reason.replace(/\s/g, "").length;
  const isReasonValid = nonWhitespaceLength >= 10;

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!adjustedEndedAt) {
      setErrorMsg("Please select an adjusted end date and time.");
      return;
    }

    if (!isReasonValid) {
      setErrorMsg("Resolution reason must contain at least 10 non-whitespace characters.");
      return;
    }

    setIsSubmitting(true);
    try {
      await api.post(`/api/v1/work-sessions/${session.id}/resolve`, {
        adjustedEndedAt: new Date(adjustedEndedAt).toISOString(),
        reason: reason.trim(),
        acknowledgedOverlap,
        // D9 optimistic concurrency token: the session version the Admin is looking at.
        expectedStartedAt: new Date(session.startedAt).toISOString(),
      });

      toast(
        `Session resolved under Option A.${isSelfResolution ? " (Recorded as Admin Self-Resolution)" : ""}`,
        "success"
      );
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error("Resolution error:", err);
      if (err.code === "OVERLAP_DETECTED") {
        setErrorMsg(
          "Adjusted end time overlaps with existing recorded sessions or breaks. Check the overlap acknowledgement box to proceed."
        );
      } else {
        setErrorMsg(err.message || "Failed to resolve session");
      }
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
          maxWidth: 520,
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
            <Clock size={16} color="#6FDC95" />
            <span style={{ fontSize: 15, fontWeight: 600, color: "#FFFFFF" }}>
              Admin Work Session Resolution (Option A)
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
        <form onSubmit={handleResolve} style={{ padding: "20px", display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Target Info */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 8,
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid rgba(255, 255, 255, 0.06)",
              fontSize: 13,
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div style={{ color: "#E8E5E1", fontWeight: 500 }}>
              {session.taskTitle || "Task"}
            </div>
            <div style={{ color: "#8A8580", fontSize: 12 }}>
              Team member: <span style={{ color: "#CFCAC4" }}>{session.userName || session.userId}</span>
            </div>
            <div style={{ color: "#8A8580", fontSize: 12 }}>
              Started at: <span style={{ color: "#CFCAC4" }}>{new Date(session.startedAt).toLocaleString()}</span>
            </div>
            {session.reasons && session.reasons.length > 0 && (
              <div style={{ marginTop: 4, color: "#FFA64D", fontSize: 11 }}>
                Flagged: {session.reasons.join(" ")}
              </div>
            )}
          </div>

          {/* D1 Indicator */}
          {isSelfResolution && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 12px",
                borderRadius: 8,
                background: "rgba(91, 158, 255, 0.1)",
                border: "1px solid rgba(91, 158, 255, 0.25)",
                color: "#5B9EFF",
                fontSize: 12,
              }}
            >
              <AlertCircle size={14} />
              <span>
                <strong>Self-Resolution (D1):</strong> Resolving your own work session will be permanently flagged as <code>isSelfResolution = true</code> in the audit ledger.
              </span>
            </div>
          )}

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

          {/* Adjusted End Time input */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label style={{ fontSize: 12, fontWeight: 500, color: "#CFCAC4" }}>
              Authoritative End Date & Time *
            </label>
            <input
              type="datetime-local"
              value={adjustedEndedAt}
              onChange={(e) => setAdjustedEndedAt(e.target.value)}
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

          {/* Reason input with D4 live count */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <label style={{ fontWeight: 500, color: "#CFCAC4" }}>
                Resolution Reason * (min. 10 chars)
              </label>
              <span style={{ color: isReasonValid ? "#6FDC95" : "#FF6B5E" }}>
                {nonWhitespaceLength} / 10 non-whitespace
              </span>
            </div>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Provide an audit explanation for setting this end time..."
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

          {/* Overlap acknowledgement checkbox (D4) */}
          <label
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              fontSize: 12,
              color: "#CFCAC4",
              cursor: "pointer",
              padding: "4px 0",
            }}
          >
            <input
              type="checkbox"
              checked={acknowledgedOverlap}
              onChange={(e) => setAcknowledgedOverlap(e.target.checked)}
              style={{ marginTop: 2, accentColor: "#6FDC95" }}
            />
            <span>
              I acknowledge that if this end time overlaps with any other recorded sessions or breaks, this explicit confirmation will be recorded in the immutable adjustment ledger (D4).
            </span>
          </label>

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
              disabled={isSubmitting || !isReasonValid || !adjustedEndedAt}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 18px",
                borderRadius: 8,
                background: isReasonValid && adjustedEndedAt ? "#6FDC95" : "#2B2B2B",
                color: isReasonValid && adjustedEndedAt ? "#0B0B0B" : "#8A8580",
                border: 0,
                fontSize: 13,
                fontWeight: 600,
                cursor: isReasonValid && adjustedEndedAt && !isSubmitting ? "pointer" : "not-allowed",
              }}
            >
              <CheckCircle2 size={14} />
              {isSubmitting ? "Resolving..." : "Confirm Option A Resolution"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
