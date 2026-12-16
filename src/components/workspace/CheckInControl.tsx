"use client";

/**
 * CheckInControl: the check-in button plus the "which task are you starting with?" step, shared by the Staff dashboard
 * tile (StaffHeroTimers).
 *
 * Rules (owner decisions):
 *  - When the person has at least one startable task, choosing one is REQUIRED (no skip). The task is started by the server in
 *    the same transaction as the check-in; its project is derived from the task.
 *  - When there is no startable task, the person can still check in without one (the real check-in time and lateness are
 *    recorded) and sees why: "No task assigned to you yet, ask your Team Lead."
 *  - If the task step fails the whole check-in was rolled back server-side: the reason is shown here and the person can use
 *    "Check in without a task" as the fallback.
 *  - Double-click safe: the button locks synchronously while a request is in flight (the server also serialises per user).
 */

import { useRef, useState } from "react";
import { LogIn } from "lucide-react";
import type { AssignedTaskItem } from "@/hooks/useStaffWorkspace";
import { useAuthStore } from "@/lib/store/auth.store";

export const NO_TASK_MESSAGE = "No task assigned to you yet, ask your Team Lead.";
/** A Team Lead or Admin has nobody to ask: they assign themselves (ROLE-03). */
export const NO_TASK_MESSAGE_LEAD = "No task assigned to you yet. Add yourself to a task to check in on it.";

interface CheckInControlProps {
  tasks: AssignedTaskItem[];
  /** Resolves when checked in; rejects with an Error (message shown inline) when the server refused. `null` = no task. */
  onCheckIn: (taskId: string | null) => Promise<unknown>;
  isPending?: boolean;
  buttonLabel?: string;
  buttonStyle: React.CSSProperties;
  /** Colour of the helper text (the hero is on a coloured card, the workspace widget on a dark one). */
  hintColor?: string;
}

const selectStyle: React.CSSProperties = {
  width: "100%", minHeight: 40, borderRadius: 8, padding: "0 10px", background: "rgba(0,0,0,0.35)", color: "#FFFFFF",
  border: "1px solid rgba(255,255,255,0.25)", minWidth: 0,
};

export function CheckInControl({ tasks, onCheckIn, isPending, buttonLabel = "Check In", buttonStyle, hintColor = "rgba(255,255,255,0.75)" }: CheckInControlProps) {
  const role = useAuthStore((st) => st.user?.role);
  const assignsOwn = role === "team_lead" || role === "admin";
  const eligible = tasks.filter((t) => t.isEligibleToStart);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);

  const run = async (taskId: string | null) => {
    if (inFlight.current) return; // second click before React re-rendered: ignore
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await onCheckIn(taskId);
      setOpen(false);
      setPick("");
    } catch (e) {
      // Only a task-step failure is shown here (the whole check-in was rolled back); a no-task failure is toasted by the hook.
      if (taskId) setError((e instanceof Error && e.message) || "That task could not be started.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const disabled = busy || !!isPending;
  const hint: React.CSSProperties = { fontSize: 12, color: hintColor };

  // Group the options by project so the person sees which project each task belongs to.
  const byProject = new Map<string, AssignedTaskItem[]>();
  for (const t of eligible) {
    const key = t.projectName || "Project";
    byProject.set(key, [...(byProject.get(key) ?? []), t]);
  }
  const groups = [...byProject.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  if (eligible.length === 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
        <div style={hint} role="status">{assignsOwn ? NO_TASK_MESSAGE_LEAD : NO_TASK_MESSAGE} You can still check in.</div>
        <button type="button" style={buttonStyle} disabled={disabled} onClick={() => run(null)}>
          <LogIn size={15} /> {disabled ? "Checking in..." : buttonLabel}
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
        <div style={hint}>Choose the task you are starting with when you check in.</div>
        <button type="button" style={buttonStyle} disabled={disabled} onClick={() => setOpen(true)}>
          <LogIn size={15} /> {buttonLabel}
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
      <label style={{ ...hint, display: "flex", flexDirection: "column", gap: 4 }}>
        Task you are starting with
        <select aria-label="Task you are starting with" value={pick} disabled={disabled} onChange={(e) => { setPick(e.target.value); setError(null); }} style={selectStyle}>
          <option value="">Choose a task...</option>
          {groups.map(([project, items]) => (
            <optgroup key={project} label={project}>
              {items.map((t) => (<option key={t.id} value={t.id}>{t.title}</option>))}
            </optgroup>
          ))}
        </select>
      </label>
      {error && (
        <div role="alert" style={{ fontSize: 12, color: "#FFC38A" }}>
          {error} Your check-in was not recorded. Pick another task, or check in without a task.
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" style={{ ...buttonStyle, opacity: pick && !disabled ? 1 : 0.5 }} disabled={!pick || disabled} onClick={() => run(pick)}>
          <LogIn size={15} /> {disabled ? "Checking in..." : "Check in & start task"}
        </button>
        {error && (
          <button type="button" style={{ ...buttonStyle, background: "transparent", color: "inherit", border: "1px solid rgba(255,255,255,0.35)" }} disabled={disabled} onClick={() => run(null)}>
            Check in without a task
          </button>
        )}
        <button type="button" style={{ ...buttonStyle, background: "transparent", color: "inherit", border: "1px solid rgba(255,255,255,0.25)" }} disabled={disabled} onClick={() => { setOpen(false); setPick(""); setError(null); }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
