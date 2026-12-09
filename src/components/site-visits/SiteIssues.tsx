"use client";

/** Site issue pieces shared by the Site Visits tab and the visit drawer: the issue card and the Raise issue dialog. */
import React, { useState } from "react";
import { format, parseISO } from "date-fns";
import { toast } from "@/lib/store/toast.store";
import { useSiteIssueMutations, type IssuePriority, type SiteIssueRecord } from "@/hooks/useEvents";
import { C, Footer, Modal, input, label, useSubmit, type Person } from "@/components/events/EventDialogs";

export const PRIORITY_COLOR: Record<IssuePriority, string> = { high: C.red, medium: C.amber, low: C.blue };
export const PRIORITY_LABEL: Record<IssuePriority, string> = { high: "High", medium: "Medium", low: "Low" };
const shortDay = (d: string) => { try { return format(parseISO(d), "MMM d"); } catch { return d; } };

export function PriorityPill({ p }: { p: IssuePriority }) {
  const c = PRIORITY_COLOR[p];
  return <span style={{ padding: "2px 10px", borderRadius: 99, fontSize: 11, fontWeight: 600, color: c, border: `1px solid ${c}66`, background: `${c}14`, whiteSpace: "nowrap" }}>{PRIORITY_LABEL[p]}</span>;
}

/** One issue. `recheck` adds the "re-checked on this visit" tick; `actions` shows Mark resolved / Reopen. */
export function IssueCard({ issue, recheck, actions = true }: {
  issue: SiteIssueRecord; actions?: boolean;
  recheck?: { visitId: string; disabled?: boolean };
}) {
  const m = useSiteIssueMutations();
  const [busy, setBusy] = useState(false);
  const checked = !!recheck && issue.checks.some((c) => c.siteVisitId === recheck.visitId);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); toast(ok, "success"); } catch (e) { toast((e instanceof Error && e.message) || "Something went wrong", "error"); } finally { setBusy(false); }
  };
  const meta = [issue.raisedOnVisitTitle ? `From: ${issue.raisedOnVisitTitle}` : "Raised separately", issue.assigneeName, issue.dueDate ? `due ${shortDay(issue.dueDate)}` : null].filter(Boolean).join(" · ");
  return (
    <div data-testid="issue-card" data-status={issue.status}
      style={{ border: `1px solid ${C.line}`, borderLeft: `3px solid ${issue.status === "resolved" ? C.muted : PRIORITY_COLOR[issue.priority]}`, borderRadius: 10, padding: "10px 12px", display: "flex", gap: 10, alignItems: "flex-start", opacity: issue.status === "resolved" ? 0.8 : 1 }}>
      {recheck && (
        <input type="checkbox" aria-label={`Re-checked on this visit: ${issue.title}`} checked={checked} disabled={busy || recheck.disabled} style={{ marginTop: 3 }} data-testid="issue-recheck"
          onChange={(e) => run(() => m.check.mutateAsync({ id: issue.id, siteVisitId: recheck.visitId, checked: e.target.checked }), e.target.checked ? "Marked as re-checked" : "Re-check removed")} />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: C.text, textDecoration: issue.status === "resolved" ? "line-through" : "none" }}>{issue.title}</span>
          <PriorityPill p={issue.priority} />
        </div>
        <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>{meta}</div>
        {issue.checks.length > 0 && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>Re-checked {issue.checks.length}× · last by {issue.checks[issue.checks.length - 1].checkedByName ?? "—"}</div>}
        {issue.status === "resolved" && <div style={{ fontSize: 11, color: C.green, marginTop: 2 }}>Resolved{issue.resolvedByName ? ` by ${issue.resolvedByName}` : ""}{issue.resolvedAt ? ` · ${shortDay(issue.resolvedAt.slice(0, 10))}` : ""}{issue.resolutionNote ? `: ${issue.resolutionNote}` : ""}</div>}
        {actions && (
          <div style={{ marginTop: 6 }}>
            {issue.status === "open"
              ? <button type="button" disabled={busy} onClick={() => run(() => m.resolve.mutateAsync({ id: issue.id }), "Issue resolved")} data-testid="issue-resolve"
                  style={{ fontSize: 11, padding: "3px 8px", borderRadius: 6, border: `1px solid ${C.line}`, background: "transparent", color: C.text, cursor: "pointer" }}>✓ Mark resolved</button>
              : <button type="button" disabled={busy} onClick={() => run(() => m.reopen.mutateAsync(issue.id), "Issue reopened")} data-testid="issue-reopen"
                  style={{ fontSize: 11, padding: "3px 8px", borderRadius: 6, border: `1px solid ${C.line}`, background: "transparent", color: C.muted, cursor: "pointer" }}>Reopen</button>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Raise an issue from the tab (optionally linked to one of the project's visits). */
export function RaiseIssueDialog({ projectId, members, visits, defaultVisitId, onClose }: {
  projectId: string; members: Person[]; visits: Array<{ id: string; label: string }>; defaultVisitId?: string; onClose: () => void;
}) {
  const m = useSiteIssueMutations();
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<IssuePriority>("medium");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [visitId, setVisitId] = useState(defaultVisitId ?? "");
  const [description, setDescription] = useState("");
  const { busy, error, run } = useSubmit(async () => {
    await m.raise.mutateAsync({ projectId, data: { title: title.trim(), priority, assigneeId: assigneeId || null, dueDate: dueDate || null, raisedOnVisitId: visitId || null, description: description.trim() || null } });
    toast("Issue raised", "success");
  }, onClose);
  return (
    <Modal title="Raise a site issue" onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <div style={{ display: "grid", gap: 12 }}>
          <div><label style={label} htmlFor="ri-title">Issue</label>
            <input id="ri-title" style={input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Water seepage near north footing" disabled={busy} autoFocus /></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            <div><label style={label} htmlFor="ri-pri">Priority</label>
              <select id="ri-pri" style={input} value={priority} onChange={(e) => setPriority(e.target.value as IssuePriority)} disabled={busy}>
                <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
              </select></div>
            <div><label style={label} htmlFor="ri-who">Assign to</label>
              <select id="ri-who" style={input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} disabled={busy}>
                <option value="">Nobody yet</option>
                {members.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></div>
            <div><label style={label} htmlFor="ri-due">Due</label><input id="ri-due" type="date" style={input} value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={busy} /></div>
          </div>
          <div><label style={label} htmlFor="ri-visit">Found on visit</label>
            <select id="ri-visit" style={input} value={visitId} onChange={(e) => setVisitId(e.target.value)} disabled={busy}>
              <option value="">Not linked to a visit</option>
              {visits.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select></div>
          <div><label style={label} htmlFor="ri-desc">Details (optional)</label>
            <textarea id="ri-desc" style={{ ...input, minHeight: 60, resize: "vertical" }} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} /></div>
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Raise issue" disabled={!title.trim()} />
      </form>
    </Modal>
  );
}
