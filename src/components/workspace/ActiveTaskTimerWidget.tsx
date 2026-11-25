"use client";

import { useEffect, useState } from "react";
import { Play, Pause, CheckSquare, Layers, FolderKanban } from "lucide-react";
import type { ActiveTaskSession } from "@/hooks/useStaffWorkspace";

interface ActiveTaskTimerWidgetProps {
  activeSession: ActiveTaskSession | null;
  onPause: (taskId: string) => void;
  isPausing?: boolean;
  onSubmitForReview: (taskId: string) => void;
  isSubmitting?: boolean;
  onPauseRevision?: (revisionId: string) => void;
}

function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function ActiveTaskTimerWidget({
  activeSession,
  onPause,
  isPausing,
  onSubmitForReview,
  isSubmitting,
  onPauseRevision,
}: ActiveTaskTimerWidgetProps) {
  const [seconds, setSeconds] = useState(activeSession?.elapsedSeconds || 0);

  useEffect(() => {
    setSeconds(activeSession?.elapsedSeconds || 0);
  }, [activeSession?.id, activeSession?.elapsedSeconds]);

  // Live tick every second when session is active
  useEffect(() => {
    if (!activeSession) return;

    const interval = setInterval(() => {
      setSeconds((prev) => prev + 1);
    }, 1000);

    return () => clearInterval(interval);
  }, [activeSession?.id]);

  if (!activeSession) {
    return (
      <div
        style={{
          background: "linear-gradient(145deg, #181817 0%, #111110 100%)",
          border: "1px dashed rgba(255, 255, 255, 0.12)",
          borderRadius: 14,
          padding: "24px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          gap: 8,
          minHeight: 180,
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 12,
            background: "rgba(255, 255, 255, 0.04)",
            display: "grid",
            placeItems: "center",
            color: "#8A8580",
          }}
        >
          <Play size={20} />
        </div>
        <div style={{ fontSize: 15, fontWeight: 500, color: "#FFFFFF" }}>No Active Task Timer</div>
        <div style={{ fontSize: 13, color: "#8A8580", maxWidth: 360 }}>
          Select an assigned task or client revision from your queue below and click Start to begin recording work.
        </div>
      </div>
    );
  }

  if (activeSession.isStale) {
    return (
      <div role="status" style={{ background: "linear-gradient(145deg, #2a2118 0%, #1a1510 100%)", border: "1px solid rgba(255, 166, 77, 0.35)", borderRadius: 14, padding: "20px 24px", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 12, color: "#FFA64D", fontWeight: 600 }}>Open session needs review. This is not a running timer.</div>
        <div style={{ fontSize: 16, fontWeight: 600, color: "#FFFFFF" }}>{activeSession.taskTitle}</div>
        <div style={{ fontSize: 12, color: "#CFCAC4" }}>
          {activeSession.projectName || "Project"} · started {new Date(activeSession.startedAt).toLocaleString()}. No time is credited until the end time is declared and approved, or an Admin resolves it.
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        background: "linear-gradient(145deg, #1c2a21 0%, #121a15 100%)",
        border: "1px solid rgba(111, 220, 149, 0.25)",
        borderRadius: 14,
        padding: "20px 24px",
        display: "flex",
        flexDirection: "column",
        gap: 16,
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.4)",
      }}
    >
      {/* Header Info */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#8A8580", marginBottom: 4 }}>
            <FolderKanban size={13} color="#6FDC95" />
            <span style={{ color: "#E8E5E1" }}>{activeSession.projectName || "Project"}</span>
            {activeSession.stageName && (
              <>
                <span>•</span>
                <span>{activeSession.stageName}</span>
              </>
            )}
            {activeSession.isClientRevision && (
              <span
                style={{
                  background: "rgba(255, 166, 77, 0.15)",
                  border: "1px solid rgba(255, 166, 77, 0.3)",
                  color: "#FFA64D",
                  padding: "2px 8px",
                  borderRadius: 12,
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                Client Revision #{activeSession.clientRevision?.revisionNumber || 1}
              </span>
            )}
          </div>
          <div style={{ fontSize: 18, fontWeight: 600, color: "#FFFFFF" }}>
            {activeSession.taskTitle}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20, background: "rgba(111, 220, 149, 0.15)", border: "1px solid rgba(111, 220, 149, 0.3)", color: "#6FDC95", fontSize: 12, fontWeight: 500 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#6FDC95", boxShadow: "0 0 8px #6FDC95" }} />
          Timer Running
        </div>
      </div>

      {/* Big Timer */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <div
          style={{
            fontFamily: "var(--font-mono, monospace)",
            fontSize: 42,
            fontWeight: 700,
            color: "#6FDC95",
            letterSpacing: "-0.02em",
          }}
        >
          {formatDuration(seconds)}
        </div>
        <div style={{ fontSize: 12, color: "#8A8580" }}>current session elapsed</div>
      </div>

      {/* Actions */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
        <button
          type="button"
          onClick={() => {
            if (activeSession.isClientRevision && activeSession.clientRevisionId && onPauseRevision) {
              onPauseRevision(activeSession.clientRevisionId);
            } else {
              onPause(activeSession.taskId);
            }
          }}
          disabled={isPausing}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "9px 16px",
            borderRadius: 8,
            background: "rgba(255, 255, 255, 0.08)",
            color: "#FFFFFF",
            border: "1px solid rgba(255, 255, 255, 0.15)",
            fontSize: 13,
            fontWeight: 500,
            cursor: isPausing ? "not-allowed" : "pointer",
            transition: "all 150ms ease",
          }}
        >
          <Pause size={14} />
          {isPausing ? "Pausing..." : "Pause Task Timer"}
        </button>

        {!activeSession.isClientRevision && (
          <button
            type="button"
            onClick={() => onSubmitForReview(activeSession.taskId)}
            disabled={isSubmitting}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "9px 16px",
              borderRadius: 8,
              background: "#6FDC95",
              color: "#0B0B0B",
              border: 0,
              fontSize: 13,
              fontWeight: 600,
              cursor: isSubmitting ? "not-allowed" : "pointer",
              transition: "all 150ms ease",
            }}
          >
            <CheckSquare size={14} />
            {isSubmitting ? "Submitting..." : "Submit for Review"}
          </button>
        )}
      </div>
    </div>
  );
}
