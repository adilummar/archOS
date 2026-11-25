"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth.store";
import {
  useStaffWorkspace,
  useStaffWorkspaceMutations,
  type StaleSessionNotice,
} from "@/hooks/useStaffWorkspace";
import { WorkdayTimerWidget } from "@/components/workspace/WorkdayTimerWidget";
import { ActiveTaskTimerWidget } from "@/components/workspace/ActiveTaskTimerWidget";
import { StaffTaskQueue } from "@/components/workspace/StaffTaskQueue";
import { toast } from "@/lib/store/toast.store";
import { DeclarationDialog } from "@/components/attendance/DeclarationDialog";
import { AttendanceCorrectionRequestPanel } from "@/components/attendance/AttendanceCorrectionRequestPanel";
import { AlertTriangle, Clock, RefreshCw } from "lucide-react";

export default function StaffWorkspacePage() {
  const params = useParams<{ firmSlug: string }>();
  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);

  const { data, isLoading, isError, refetch } = useStaffWorkspace();
  const mutations = useStaffWorkspaceMutations();

  const [selectedDeclarationSession, setSelectedDeclarationSession] = useState<StaleSessionNotice | null>(null);

  if (isLoading) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: "calc(100vh - 52px)",
          color: "#8A8580",
          gap: 12,
          fontSize: 14,
        }}
      >
        <RefreshCw size={18} className="animate-spin" />
        Loading your workspace...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div
        style={{
          padding: 32,
          textAlign: "center",
          color: "#FF6B5E",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 12,
        }}
      >
        <div>Failed to load workspace data.</div>
        <button
          type="button"
          onClick={() => refetch()}
          style={{
            padding: "8px 16px",
            borderRadius: 8,
            background: "#222220",
            color: "#FFFFFF",
            border: "1px solid #333333",
            cursor: "pointer",
          }}
        >
          Try Again
        </button>
      </div>
    );
  }

  const { workday, activeTaskSession, assignedTasks, clientRevisions, staleSessions } = data;

  return (
    <div
      style={{
        padding: "24px 28px",
        display: "flex",
        flexDirection: "column",
        gap: 20,
        maxWidth: 1440,
        margin: "0 auto",
      }}
    >
      {/* Workspace Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 600, color: "#FFFFFF", margin: 0 }}>
            Team Workspace
          </h1>
          <p style={{ fontSize: 13, color: "#8A8580", margin: "4px 0 0" }}>
            Welcome, {user?.name || "Team member"}. Manage your studio attendance, active task timer, and assigned work.
          </p>
        </div>

        <div style={{ fontSize: 12, color: "#8A8580", background: "rgba(255, 255, 255, 0.04)", padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255, 255, 255, 0.08)" }}>
          {new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "short", day: "numeric" })}
        </div>
      </div>

      {/* Stale Session Alert Banner */}
      {staleSessions.length > 0 && (
        <div
          style={{
            background: "rgba(255, 166, 77, 0.08)",
            border: "1px solid rgba(255, 166, 77, 0.25)",
            borderRadius: 12,
            padding: "14px 18px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <AlertTriangle size={18} color="#FFA64D" style={{ flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#FFA64D" }}>
                Open work session requiring end-time declaration
              </div>
              <div style={{ fontSize: 12, color: "#CFCAC4", marginTop: 2 }}>
                You have {staleSessions.length} session from a previous day left open without a recorded stop time.
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {staleSessions.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => setSelectedDeclarationSession(session)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "7px 14px",
                  borderRadius: 6,
                  background: "#FFA64D",
                  color: "#0B0B0B",
                  border: 0,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <Clock size={12} />
                {session.pendingDeclaration ? "Declaration Pending Review" : "Declare End Time"}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Top Grid: Workday Timer & Active Task Timer */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        <WorkdayTimerWidget
          workday={workday}
          tasks={data.assignedTasks}
          onCheckIn={(taskId) => mutations.checkInAsync(taskId ? { taskId } : {})}
          isCheckingIn={mutations.isCheckingIn}
          onCheckOut={() => {
            if (data.workday.hasAttendanceToday) {
              workday.attendanceSessionId ? mutations.checkOut(workday.attendanceSessionId) : toast("No active workday found. Refresh and try again.", "error");
            }
          }}
          isCheckingOut={mutations.isCheckingOut}
          onStartBreak={() => workday.attendanceSessionId && mutations.startBreak(workday.attendanceSessionId)}
          isStartingBreak={mutations.isStartingBreak}
          onEndBreak={() => workday.attendanceSessionId && mutations.endBreak(workday.attendanceSessionId)}
          isEndingBreak={mutations.isEndingBreak}
          onInterimDeparture={() => workday.attendanceSessionId && mutations.interimDeparture({ sessionId: workday.attendanceSessionId })}
          isInterimDeparting={mutations.isInterimDeparting}
        />

        <ActiveTaskTimerWidget
          activeSession={activeTaskSession}
          onPause={(taskId) => mutations.pauseTask(taskId)}
          isPausing={mutations.isPausingTask}
          onSubmitForReview={(taskId) => mutations.submitTask(taskId)}
          isSubmitting={mutations.isSubmittingTask}
          onPauseRevision={(revId) => mutations.pauseRevision(revId)}
        />
      </div>

      {/* Task queue (D2: no colleague availability/attendance information is shown or fetched) */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
        <StaffTaskQueue
          assignedTasks={assignedTasks}
          clientRevisions={clientRevisions}
          activeSession={activeTaskSession}
          onStartTask={(taskId) => mutations.startTask(taskId)}
          isStartingTask={mutations.isStartingTask}
          onPauseTask={(taskId) => mutations.pauseTask(taskId)}
          isPausingTask={mutations.isPausingTask}
          onSubmitTask={(taskId) => mutations.submitTask(taskId)}
          isSubmittingTask={mutations.isSubmittingTask}
          onStartRevision={(revId) => mutations.startRevision(revId)}
          isStartingRevision={mutations.isStartingRevision}
          onPauseRevision={(revId) => mutations.pauseRevision(revId)}
          isPausingRevision={mutations.isPausingRevision}
        />

      </div>

      {/* Missed / accidental checkout correction requests (own history; approval is needed before any credit) */}
      {user && firm && user.role === "staff" && <AttendanceCorrectionRequestPanel firmId={firm.id} userId={user.id} />}

      {/* Declaration Dialog Modal */}
      {selectedDeclarationSession && (
        <DeclarationDialog
          session={selectedDeclarationSession}
          isOpen={Boolean(selectedDeclarationSession)}
          onClose={() => setSelectedDeclarationSession(null)}
          onSuccess={() => refetch()}
        />
      )}
    </div>
  );
}
