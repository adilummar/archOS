"use client";

/**
 * Staff dashboard blocks that used to live only on the separate Team Workspace page:
 *  - StaleSessionBanner: open work sessions from an earlier day that need an end-time declaration (opens the existing DeclarationDialog);
 *  - StaffWorkQueue: the assigned-task queue and the client revisions (the existing StaffTaskQueue, unchanged).
 * Both read the SAME query as the timers (GET /api/v1/staff-workspace), so there is no extra request and no second source of truth.
 * The timers themselves stay in StaffHeroTimers (the only timer implementation).
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateAttendanceData } from "@/lib/query-invalidation";
import { AlertTriangle, Clock } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useStaffWorkspace, useStaffWorkspaceMutations, type StaleSessionNotice } from "@/hooks/useStaffWorkspace";
import { StaffTaskQueue } from "@/components/workspace/StaffTaskQueue";
import { DeclarationDialog } from "@/components/attendance/DeclarationDialog";

export function StaleSessionBanner() {
  const { data } = useStaffWorkspace();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<StaleSessionNotice | null>(null);
  const firm = useAuthStore((s) => s.firm);
  const isLead = useAuthStore((s) => s.user?.role) === "team_lead";
  // End-time declarations exist ONLY for firms without attendance tracking (the server refuses them otherwise). In an attendance firm an Admin /
  // Team Lead resolves the session, so the person is told that instead of being offered a button that fails.
  const declarationsAllowed = !(firm?.enabledFeatures ?? []).includes("ATTENDANCE");
  const stale = data?.staleSessions ?? [];
  if (stale.length === 0) return null;
  return (
    <>
      <div
        role="alert"
        data-testid="stale-session-banner"
        id="stale-session-banner"
        style={{
          background: "rgba(255, 166, 77, 0.08)", border: "1px solid rgba(255, 166, 77, 0.25)", borderRadius: 12, padding: "14px 18px",
          display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", margin: "12px 0 0",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <AlertTriangle size={18} color="#FFA64D" style={{ flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "#FFA64D" }}>{declarationsAllowed ? "Open work session requiring end-time declaration" : "Open work session from an earlier day"}</div>
            <div style={{ fontSize: 12, color: "#CFCAC4", marginTop: 2 }}>
              You have {stale.length} session{stale.length === 1 ? "" : "s"} from a previous day left open without a recorded stop time. It is not a running timer.{declarationsAllowed ? "" : isLead ? " An Admin will resolve it (Tasks → Approvals); tell them when you really stopped." : " Your Admin or Team Lead will resolve it (Tasks → Approvals); tell them when you really stopped."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {declarationsAllowed && stale.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelected(s)}
              style={{
                display: "inline-flex", alignItems: "center", gap: 6, padding: "9px 14px", borderRadius: 6, background: "#FFA64D", color: "#0B0B0B",
                border: 0, fontSize: 12, fontWeight: 600, cursor: "pointer", minHeight: 40,
              }}
            >
              <Clock size={12} />
              {s.pendingDeclaration ? "Declaration Pending Review" : "Declare End Time"}
            </button>
          ))}
        </div>
      </div>
      {declarationsAllowed && selected && <DeclarationDialog session={selected} isOpen onClose={() => setSelected(null)} onSuccess={() => invalidateAttendanceData(qc)} />}
    </>
  );
}

export function StaffWorkQueue() {
  const { data } = useStaffWorkspace();
  const m = useStaffWorkspaceMutations();
  if (!data) return null;
  return (
    <section aria-label="My assigned work" data-testid="staff-work-queue" style={{ marginTop: 14 }}>
      <StaffTaskQueue
        assignedTasks={data.assignedTasks}
        clientRevisions={data.clientRevisions}
        activeSession={data.activeTaskSession}
        onStartTask={(taskId) => m.startTask(taskId)}
        isStartingTask={m.isStartingTask}
        onPauseTask={(taskId) => m.pauseTask(taskId)}
        isPausingTask={m.isPausingTask}
        onSubmitTask={(taskId) => m.submitTask(taskId)}
        isSubmittingTask={m.isSubmittingTask}
        onStartRevision={(revId) => m.startRevision(revId)}
        isStartingRevision={m.isStartingRevision}
        onPauseRevision={(revId) => m.pauseRevision(revId)}
        isPausingRevision={m.isPausingRevision}
      />
    </section>
  );
}
