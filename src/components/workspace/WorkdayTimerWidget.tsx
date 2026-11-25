"use client";

import { useEffect, useState } from "react";
import { LogOut, Coffee, ArrowRight, Clock, AlertCircle } from "lucide-react";
import type { WorkdayState, AssignedTaskItem } from "@/hooks/useStaffWorkspace";
import { describeLate } from "@/hooks/useStaffWorkspace";
import { CheckInControl } from "./CheckInControl";

const checkInButtonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  padding: "10px 18px",
  borderRadius: 8,
  background: "#6FDC95",
  color: "#0B0B0B",
  border: 0,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  transition: "all 150ms ease",
};

interface WorkdayTimerWidgetProps {
  workday: WorkdayState;
  /** Assigned tasks of the person (startable ones are offered when checking in). */
  tasks: AssignedTaskItem[];
  /** `taskId` = the task to start with the check-in, `null` = check in without a task. Must reject when the server refused. */
  onCheckIn: (taskId: string | null) => Promise<unknown>;
  isCheckingIn?: boolean;
  onCheckOut: () => void;
  isCheckingOut?: boolean;
  onStartBreak: () => void;
  isStartingBreak?: boolean;
  onEndBreak: () => void;
  isEndingBreak?: boolean;
  onInterimDeparture: () => void;
  isInterimDeparting?: boolean;
}

function formatDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function WorkdayTimerWidget({
  workday,
  tasks,
  onCheckIn,
  isCheckingIn,
  onCheckOut,
  isCheckingOut,
  onStartBreak,
  isStartingBreak,
  onEndBreak,
  isEndingBreak,
  onInterimDeparture,
  isInterimDeparting,
}: WorkdayTimerWidgetProps) {
  const [seconds, setSeconds] = useState(workday.accumulatedWorkSeconds);

  useEffect(() => {
    setSeconds(workday.accumulatedWorkSeconds);
  }, [workday.accumulatedWorkSeconds]);

  // Live tick only if actively working
  useEffect(() => {
    if (workday.status !== "working") return;

    const interval = setInterval(() => {
      setSeconds((prev) => prev + 1);
    }, 1000);

    return () => clearInterval(interval);
  }, [workday.status]);

  const getStatusBadge = () => {
    switch (workday.status) {
      case "working":
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20, background: "rgba(111, 220, 149, 0.15)", border: "1px solid rgba(111, 220, 149, 0.3)", color: "#6FDC95", fontSize: 12, fontWeight: 500 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#6FDC95", boxShadow: "0 0 8px #6FDC95" }} />
            In Studio (Working)
          </span>
        );
      case "on_break":
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20, background: "rgba(255, 166, 77, 0.15)", border: "1px solid rgba(255, 166, 77, 0.3)", color: "#FFA64D", fontSize: 12, fontWeight: 500 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#FFA64D", boxShadow: "0 0 8px #FFA64D" }} />
            On Break
          </span>
        );
      case "interim_away":
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20, background: "rgba(91, 158, 255, 0.15)", border: "1px solid rgba(91, 158, 255, 0.3)", color: "#5B9EFF", fontSize: 12, fontWeight: 500 }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#5B9EFF" }} />
            Interim Departure
          </span>
        );
      case "checked_out":
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20, background: "rgba(255, 255, 255, 0.08)", border: "1px solid rgba(255, 255, 255, 0.15)", color: "#8A8580", fontSize: 12, fontWeight: 500 }}>
            Checked Out
          </span>
        );
      default:
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20, background: "rgba(255, 255, 255, 0.05)", border: "1px solid rgba(255, 255, 255, 0.1)", color: "#8A8580", fontSize: 12, fontWeight: 500 }}>
            Not Checked In
          </span>
        );
    }
  };

  return (
    <div
      style={{
        background: "linear-gradient(145deg, #181817 0%, #111110 100%)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        borderRadius: 14,
        padding: "20px 24px",
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Clock size={16} color="#8A8580" />
          <span style={{ fontSize: 13, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", color: "#8A8580" }}>
            Studio Workday Timer
          </span>
        </div>
        {getStatusBadge()}
      </div>

      <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <div
          style={{
            fontFamily: "var(--font-mono, monospace)",
            fontSize: 38,
            fontWeight: 600,
            color: workday.status === "working" ? "#FFFFFF" : workday.status === "on_break" ? "#FFA64D" : "#8A8580",
            letterSpacing: "-0.02em",
          }}
        >
          {formatDuration(seconds)}
        </div>
        <div style={{ fontSize: 12, color: "#8A8580" }}>accumulated workday</div>
        {describeLate(workday.late) && (
          <div style={{ fontSize: 12, marginTop: 4, color: workday.late?.status === "late" ? "#FFC38A" : workday.late?.status === "on_time" ? "#9FE8B5" : "#8A8580" }}>
            Check-in: {describeLate(workday.late)}
          </div>
        )}
      </div>

      {workday.activeBreak && (
        <div style={{ fontSize: 12, color: "#FFA64D", background: "rgba(255, 166, 77, 0.08)", padding: "8px 12px", borderRadius: 8 }}>
          Current break elapsed: {formatDuration(workday.activeBreak.elapsedSeconds)}
        </div>
      )}

      {/* Action Buttons */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
        {workday.status === "not_checked_in" && (
          <CheckInControl tasks={tasks} onCheckIn={onCheckIn} isPending={isCheckingIn} buttonLabel="Check In to Studio" buttonStyle={checkInButtonStyle} hintColor="#8A8580" />
        )}

        {workday.status === "working" && (
          <>
            <button
              type="button"
              onClick={onStartBreak}
              disabled={isStartingBreak}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 14px",
                borderRadius: 8,
                background: "rgba(255, 166, 77, 0.12)",
                color: "#FFA64D",
                border: "1px solid rgba(255, 166, 77, 0.25)",
                fontSize: 13,
                fontWeight: 500,
                cursor: isStartingBreak ? "not-allowed" : "pointer",
              }}
            >
              <Coffee size={14} />
              {isStartingBreak ? "Pausing..." : "Take Break"}
            </button>

            <button
              type="button"
              onClick={onInterimDeparture}
              disabled={isInterimDeparting}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 14px",
                borderRadius: 8,
                background: "rgba(255, 255, 255, 0.05)",
                color: "#CFCAC4",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                fontSize: 13,
                fontWeight: 500,
                cursor: isInterimDeparting ? "not-allowed" : "pointer",
              }}
            >
              <ArrowRight size={14} />
              Step Away
            </button>

            <button
              type="button"
              onClick={onCheckOut}
              disabled={isCheckingOut}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 14px",
                borderRadius: 8,
                background: "rgba(255, 107, 94, 0.12)",
                color: "#FF6B5E",
                border: "1px solid rgba(255, 107, 94, 0.25)",
                fontSize: 13,
                fontWeight: 500,
                marginLeft: "auto",
                cursor: isCheckingOut ? "not-allowed" : "pointer",
              }}
            >
              <LogOut size={14} />
              {isCheckingOut ? "Checking out..." : "Check Out"}
            </button>
          </>
        )}

        {workday.status === "on_break" && (
          <button
            type="button"
            onClick={onEndBreak}
            disabled={isEndingBreak}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 18px",
              borderRadius: 8,
              background: "#6FDC95",
              color: "#0B0B0B",
              border: 0,
              fontSize: 13,
              fontWeight: 600,
              cursor: isEndingBreak ? "not-allowed" : "pointer",
            }}
          >
            <Clock size={15} />
            {isEndingBreak ? "Resuming..." : "Return from Break"}
          </button>
        )}

        {workday.status === "interim_away" && (
          <CheckInControl tasks={tasks} onCheckIn={onCheckIn} isPending={isCheckingIn} buttonLabel="Return to Studio" buttonStyle={checkInButtonStyle} hintColor="#8A8580" />
        )}

        {workday.status === "checked_out" && (
          <span style={{ fontSize: 13, color: "#8A8580", fontStyle: "italic" }}>
            You have checked out for today. See you tomorrow!
          </span>
        )}
      </div>
    </div>
  );
}
