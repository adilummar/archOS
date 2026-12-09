"use client";

/**
 * Site issue pieces shared by the Site Visits tab and the visit drawer: the issue card (re-check tick, edit, resolve with an
 * optional note, reopen, overdue flag), the Raise / Edit issue dialog and the shared sort order.
 */
import React, { useState } from "react";
import { format, parseISO } from "date-fns";
import { toast } from "@/lib/store/toast.store";
import { useSiteIssueMutations, type IssuePriority, type SiteIssueRecord } from "@/hooks/useEvents";
import { C, Footer, Modal, input, label, useSubmit, type Person } from "@/components/events/EventDialogs";

export const PRIORITY_COLOR: Record<IssuePriority, string> = { high: C.red, medium: C.amber, low: C.blue };
export const PRIORITY_LABEL: Record<IssuePriority, string> = { high: "High", medium: "Medium", low: "Low" };
const PRIORITY_RANK: Record<IssuePriority, number> = { high: 0, medium: 1, low: 2 };
const shortDay = (d: string) => { try { return format(parseISO(d), "MMM d"); } catch { return d; } };

/** An open issue whose due date is before today (firm-local YYYY-MM-DD). */
export const isOverdue = (i: SiteIssueRecord, today: string) => i.status === "open" && !!i.dueDate && i.dueDate < today;

/** Open issues: High first, then the earliest due date (none last), then newest. Solved issues: most recently resolved first. */
export function sortIssues(list: SiteIssueRecord[]): SiteIssueRecord[] {
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    if (a.status === "resolved") return (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? "");
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99")
      || b.createdAt.localeCompare(a.createdAt);
  });
}

export function PriorityPill({ p }: { p: IssuePriority }) {
  const c = PRIORITY_COLOR[p];
  return <span style={{ padding: "2px 10px", borderRadius: 99, fontSize: 11, fontWeight: 600, color: c, border: `1px solid ${c}66`, background: `${c}14`, whiteSpace: "nowrap" }}>{PRIORITY_LABEL[p]}</span>;
}

const actBtn = (color: string = C.text): React.CSSProperties => ({ fontSize: 11, padding: "3px 8px", borderRadius: 6, borderWidth: 1, borderStyle: "solid", borderColor: C.line, background: "transparent", color, cursor: "pointer" });

/**
 * One issue. `recheck` adds the "re-checked on this visit" tick; `actions` shows Edit / Mark resolved / Reopen; `members` feeds the
 * Edit dialog's assignee list (without it there is no Edit).
 */
export function IssueCard({ issue, recheck, actions = true, today, members }: {
  issue: SiteIssueRecord; actions?: boolean; today: string; members?: Person[];
  recheck?: { visitId: string; disabled?: boolean };
}) {
  const m = useSiteIssueMutations();
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [showMore, setShowMore] = useState(false);
  // set once resolved: keeps the buttons hidden until the refreshed list moves the card to "Previously solved"
  const [resolvedLocally, setResolvedLocally] = useState(false);
  const checked = !!recheck && issue.checks.some((c) => c.siteVisitId === recheck.visitId);
  const overdue = isOverdue(issue, today);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return false;
    setBusy(true);
    try { await fn(); toast(ok, "success"); return true; } catch (e) { toast((e instanceof Error && e.message) || "Something went wrong", "error"); return false; } finally { setBusy(false); }
  };
  const resolve = async () => { if (await run(() => m.resolve.mutateAsync({ id: issue.id, note: note.trim() || null }), "Issue resolved")) { setResolvedLocally(true); setResolving(false); setNote(""); } };
  const meta = [issue.raisedOnVisitTitle ? `From: ${issue.raisedOnVisitTitle}` : "Raised separately", issue.raisedByName ? `by ${issue.raisedByName}` : null, issue.assigneeName ? `→ ${issue.assigneeName}` : null].filter(Boolean).join(" · ");
  const longText = (issue.description ?? "").length > 140;
  return (
    <div data-testid="issue-card" data-status={issue.status} data-overdue={overdue || undefined}
      style={{ borderTop: `1px solid ${overdue ? "rgba(255,154,143,0.45)" : C.line}`, borderRight: `1px solid ${overdue ? "rgba(255,154,143,0.45)" : C.line}`, borderBottom: `1px solid ${overdue ? "rgba(255,154,143,0.45)" : C.line}`, borderLeft: `3px solid ${issue.status === "resolved" ? C.muted : PRIORITY_COLOR[issue.priority]}`, borderRadius: 10, padding: "10px 12px", display: "flex", gap: 10, alignItems: "flex-start", opacity: issue.status === "resolved" ? 0.8 : 1 }}>
      {recheck && (
        <input type="checkbox" aria-label={`Re-checked on this visit: ${issue.title}`} checked={checked} disabled={busy || recheck.disabled} style={{ marginTop: 3 }} data-testid="issue-recheck"
          onChange={(e) => run(() => m.check.mutateAsync({ id: issue.id, siteVisitId: recheck.visitId, checked: e.target.checked }), e.target.checked ? "Marked as re-checked" : "Re-check removed")} />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: C.text, textDecoration: issue.status === "resolved" ? "line-through" : "none", overflowWrap: "anywhere" }}>{issue.title}</span>
          <span style={{ display: "inline-flex", gap: 6, flexShrink: 0 }}>
            {overdue && <span data-testid="issue-overdue" style={{ padding: "2px 8px", borderRadius: 99, fontSize: 11, fontWeight: 600, color: C.red, background: "rgba(255,154,143,0.12)" }}>Overdue</span>}
            <PriorityPill p={issue.priority} />
          </span>
        </div>
        {issue.description && (
          <div style={{ fontSize: 12, color: C.text, opacity: 0.85, marginTop: 4, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} data-testid="issue-details">
            {longText && !showMore ? `${issue.description!.slice(0, 140)}…` : issue.description}
            {longText && <button type="button" onClick={() => setShowMore((v) => !v)} style={{ background: "none", border: 0, color: C.green, fontSize: 11, cursor: "pointer", marginLeft: 4 }}>{showMore ? "Less" : "More"}</button>}
          </div>
        )}
        <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>
          {meta}{issue.dueDate ? <> · <span style={{ color: overdue ? C.red : C.muted }}>due {shortDay(issue.dueDate)}</span></> : null}
        </div>
        {issue.checks.length > 0 && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>Re-checked {issue.checks.length}× · last by {issue.checks[issue.checks.length - 1].checkedByName ?? "—"} on {shortDay(issue.checks[issue.checks.length - 1].checkedAt.slice(0, 10))}</div>}
        {issue.status === "resolved" && <div style={{ fontSize: 11, color: C.green, marginTop: 2, overflowWrap: "anywhere" }}>Resolved{issue.resolvedByName ? ` by ${issue.resolvedByName}` : ""}{issue.resolvedAt ? ` · ${shortDay(issue.resolvedAt.slice(0, 10))}` : ""}{issue.resolutionNote ? `: ${issue.resolutionNote}` : ""}</div>}
        {actions && !resolving && !(resolvedLocally && issue.status === "open") && (
          <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
            {issue.status === "open"
              ? <>
                  <button type="button" disabled={busy} onClick={() => setResolving(true)} data-testid="issue-resolve" style={actBtn()}>✓ Mark resolved</button>
                  {members && <button type="button" disabled={busy} onClick={() => setEditing(true)} data-testid="issue-edit" style={actBtn(C.muted)}>Edit</button>}
                </>
              : <button type="button" disabled={busy} onClick={() => run(() => m.reopen.mutateAsync(issue.id), "Issue reopened")} data-testid="issue-reopen" style={actBtn(C.muted)}>Reopen</button>}
          </div>
        )}
        {actions && resolving && (
          <div style={{ marginTop: 8, display: "grid", gap: 6 }} data-testid="issue-resolve-form">
            <input style={{ ...input, fontSize: 12 }} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="How was it fixed? (optional)" aria-label={`Resolution note: ${issue.title}`} disabled={busy} autoFocus
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void resolve(); } if (e.key === "Escape") { e.preventDefault(); setResolving(false); } }} />
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" disabled={busy} onClick={resolve} data-testid="issue-resolve-confirm" style={{ ...actBtn(C.green), borderColor: "rgba(111,220,149,0.45)" }}>{busy ? "Saving…" : "Resolve"}</button>
              <button type="button" disabled={busy} onClick={() => { setResolving(false); setNote(""); }} style={actBtn(C.muted)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      {editing && members && <IssueDialog issue={issue} projectId={issue.projectId} members={members} visits={[]} onClose={() => setEditing(false)} />}
    </div>
  );
}

/**
 * Raise an issue (optionally linked to one of the project's visits), or edit one (`issue` given): title, priority, assignee, due
 * date and details. The visit an issue was found on is fixed once raised.
 */
export function IssueDialog({ issue, projectId, members, visits, defaultVisitId, onClose }: {
  issue?: SiteIssueRecord; projectId: string; members: Person[]; visits: Array<{ id: string; label: string }>; defaultVisitId?: string; onClose: () => void;
}) {
  const m = useSiteIssueMutations();
  const [title, setTitle] = useState(issue?.title ?? "");
  const [priority, setPriority] = useState<IssuePriority>(issue?.priority ?? "medium");
  const [assigneeId, setAssigneeId] = useState(issue?.assigneeId ?? "");
  const [dueDate, setDueDate] = useState(issue?.dueDate ?? "");
  const [visitId, setVisitId] = useState(defaultVisitId ?? "");
  const [description, setDescription] = useState(issue?.description ?? "");
  // keep a current assignee who has since left the project selectable, so opening Edit does not silently change it
  const people = issue?.assigneeId && !members.some((p) => p.id === issue.assigneeId) ? [...members, { id: issue.assigneeId, name: issue.assigneeName ?? "Former member" }] : members;
  const data = { title: title.trim(), priority, assigneeId: assigneeId || null, dueDate: dueDate || null, description: description.trim() || null };
  const changed = !issue || data.title !== issue.title || priority !== issue.priority || data.assigneeId !== issue.assigneeId || data.dueDate !== issue.dueDate || data.description !== issue.description;
  const { busy, error, run } = useSubmit(async () => {
    if (issue) {
      await m.update.mutateAsync({ id: issue.id, data });
      toast("Issue updated", "success");
    } else {
      await m.raise.mutateAsync({ projectId, data: { ...data, raisedOnVisitId: visitId || null } });
      toast("Issue raised", "success");
    }
  }, onClose);
  return (
    <Modal title={issue ? "Edit site issue" : "Raise a site issue"} onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <div style={{ display: "grid", gap: 12 }}>
          <div><label style={label} htmlFor="ri-title">Issue</label>
            <input id="ri-title" style={input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Water seepage near north footing" disabled={busy} autoFocus /></div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
            <div><label style={label} htmlFor="ri-pri">Priority</label>
              <select id="ri-pri" style={input} value={priority} onChange={(e) => setPriority(e.target.value as IssuePriority)} disabled={busy}>
                <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
              </select></div>
            <div><label style={label} htmlFor="ri-who">Assign to</label>
              <select id="ri-who" style={input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} disabled={busy}>
                <option value="">Nobody yet</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></div>
            <div><label style={label} htmlFor="ri-due">Due</label><input id="ri-due" type="date" style={input} value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={busy} /></div>
          </div>
          {issue
            ? <div style={{ fontSize: 12, color: C.muted }}>Found on: {issue.raisedOnVisitTitle ?? "not linked to a visit"}</div>
            : <div><label style={label} htmlFor="ri-visit">Found on visit</label>
                <select id="ri-visit" style={input} value={visitId} onChange={(e) => setVisitId(e.target.value)} disabled={busy}>
                  <option value="">Not linked to a visit</option>
                  {visits.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select></div>}
          <div><label style={label} htmlFor="ri-desc">Details (optional)</label>
            <textarea id="ri-desc" style={{ ...input, minHeight: 60, resize: "vertical" }} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} disabled={busy} /></div>
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel={issue ? "Save issue" : "Raise issue"} disabled={!title.trim() || !changed} />
      </form>
    </Modal>
  );
}

/** Kept for the tab's "+ Raise issue" button. */
export const RaiseIssueDialog = (p: Omit<React.ComponentProps<typeof IssueDialog>, "issue">) => <IssueDialog {...p} />;
