"use client";

/**
 * Meeting action items (meetings redesign step 3, docs/MEETINGS_PLAN.md). Shown inside the MeetingDrawer for a saved meeting.
 *
 * "Agreed in this meeting": add an item (what, who: a project member / Client / Consultant, by when), tick done, edit, delete,
 * or turn it into a Task (Admin / Team Lead, staff-owned items, a stage is needed) or a Site issue (SITE_REPORTS).
 * "From earlier meetings": the project's still-open items agreed before this meeting, with a "Reviewed" tick for this meeting
 * (items ticked here stay listed after they are done). Each change saves at once, separately from the drawer's Save button.
 * Rules mirror services/meeting-action-item.service.ts; the server has the final say.
 */
import React, { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { Check, Loader2, MoreHorizontal, Plus } from "lucide-react";
import { C, input, type Person } from "@/components/events/EventDialogs";
import { useActionItemMutations, useActionItems, type ActionItemRecord, type EventRecord } from "@/hooks/useEvents";
import { useProjectStages } from "@/hooks/useProjects";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";

type OwnerKind = ActionItemRecord["ownerKind"];
export type ActionSummary = { open: number; total: number; overdue: number };

const fmtDay = (d: string) => { try { return format(parseISO(d), "d MMM"); } catch { return d; } };
const smallBtn: React.CSSProperties = { minHeight: 30, padding: "0 10px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", background: "transparent", color: C.text, border: `1px solid ${C.line}`, display: "inline-flex", alignItems: "center", gap: 5 };
const chip = (color: string): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", padding: "1px 7px", borderRadius: 99, fontSize: 10.5, fontWeight: 600, color, border: `1px solid ${color}55`, background: `${color}14`, whiteSpace: "nowrap" });
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/** Items agreed in `meeting`, and earlier open items carried into it. Pure, so the tab and the drawer agree. */
export function itemsForMeeting(items: ActionItemRecord[], meeting: Pick<EventRecord, "id" | "startsAt">) {
  const own = items.filter((i) => i.meetingId === meeting.id);
  const carried = items.filter((i) => i.meetingId !== meeting.id
    && (i.meetingStartsAt === null || i.meetingStartsAt < meeting.startsAt)
    && (i.status === "open" || i.reviews.some((r) => r.meetingId === meeting.id)));
  return { own, carried };
}
export const isItemOverdue = (i: ActionItemRecord, today: string) => i.status === "open" && !!i.dueDate && i.dueDate < today;

interface Props {
  meeting: EventRecord;
  /** Project members who can own an item (lead + active staff). */
  members: Person[];
  today: string;
  /** Whether the signed-in user may change this project's meetings (EventRecord.canManage). */
  canManage: boolean;
  projectCancelled?: boolean;
}

export function ActionItemsSection({ meeting, members, today, canManage, projectCancelled }: Props) {
  const firm = useAuthStore((s) => s.firm);
  const role = useAuthStore((s) => s.user?.role ?? "");
  const firmId = firm?.id ?? "";
  const q = useActionItems(firmId, meeting.projectId);
  const { own, carried } = useMemo(() => itemsForMeeting(q.data ?? [], meeting), [q.data, meeting]);
  const writable = canManage && !projectCancelled;
  const canAdd = writable && meeting.status !== "cancelled";
  const canReview = writable && meeting.status !== "cancelled";
  const features = firm?.enabledFeatures ?? [];
  const canTask = (role === "admin" || role === "team_lead") && features.includes("TASKS");
  const canIssue = features.includes("SITE_REPORTS");

  if (q.isLoading) return <div style={{ fontSize: 12, color: C.muted }}>Loading action items…</div>;
  if (q.isError) return <div role="alert" style={{ fontSize: 12, color: C.red }}>Could not load action items. <button type="button" onClick={() => q.refetch()} style={{ background: "none", border: 0, color: C.green, cursor: "pointer" }}>Retry</button></div>;

  return (
    <div style={{ display: "grid", gap: 14 }} data-testid="action-items">
      <div style={{ display: "grid", gap: 8 }}>
        {own.length === 0 && <div style={{ fontSize: 12, color: C.muted }}>Nothing agreed yet.</div>}
        {own.map((i) => <ItemRow key={i.id} item={i} meeting={meeting} members={members} today={today} writable={writable} canTask={canTask} canIssue={canIssue} />)}
        {canAdd && <ItemForm meeting={meeting} members={members} />}
      </div>
      {carried.length > 0 && (
        <div style={{ display: "grid", gap: 8 }} data-testid="action-items-carried">
          <div style={{ fontSize: 11, letterSpacing: "0.05em", textTransform: "uppercase", color: C.muted }}>From earlier meetings · {carried.filter((i) => i.status === "open").length} open</div>
          {carried.map((i) => <ItemRow key={i.id} item={i} meeting={meeting} members={members} today={today} writable={writable} canTask={canTask} canIssue={canIssue} carried canReview={canReview} />)}
        </div>
      )}
    </div>
  );
}

/** Summary for the drawer's section header. */
export function useActionSummary(projectId: string, meeting: EventRecord | undefined, today: string): ActionSummary | null {
  const firmId = useAuthStore((s) => s.firm?.id ?? "");
  const q = useActionItems(firmId, projectId, !!meeting);
  return useMemo(() => {
    if (!meeting || !q.data) return null;
    const { own, carried } = itemsForMeeting(q.data, meeting);
    const all = [...own, ...carried];
    return { open: all.filter((i) => i.status === "open").length, total: all.length, overdue: all.filter((i) => isItemOverdue(i, today)).length };
  }, [q.data, meeting, today]);
}

// ─── One item ──────────────────────────────────────────────────────────────────────────────────────────────────────
function ItemRow({ item, meeting, members, today, writable, canTask, canIssue, carried, canReview }: {
  item: ActionItemRecord; meeting: EventRecord; members: Person[]; today: string; writable: boolean; canTask: boolean; canIssue: boolean; carried?: boolean; canReview?: boolean;
}) {
  const m = useActionItemMutations();
  const [mode, setMode] = useState<"view" | "menu" | "edit" | "task" | "confirmDelete">("view");
  const [busy, setBusy] = useState(false);
  const converted = !!item.taskId || !!item.siteIssueId;
  const done = item.status === "done";
  const overdue = isItemOverdue(item, today);
  const reviewed = item.reviews.some((r) => r.meetingId === meeting.id);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); if (ok) toast(ok, "success"); setMode("view"); } catch (e) { toast(errText(e), "error"); } finally { setBusy(false); }
  };

  if (mode === "edit") return <ItemForm meeting={meeting} members={members} item={item} onDone={() => setMode("view")} />;

  const linkChip = item.taskId ? <span style={chip(C.blue)} title={item.taskTitle ?? undefined}>Task · {item.taskStatus ?? "removed"}</span>
    : item.siteIssueId ? <span style={chip(C.amber)} title={item.siteIssueTitle ?? undefined}>Site issue · {item.siteIssueStatus ?? "removed"}</span>
    : null;

  return (
    <div data-testid="action-item" data-status={item.status} style={{ border: `1px solid ${overdue ? "rgba(255,154,143,0.4)" : C.line}`, borderRadius: 10, padding: "9px 10px", background: "#151515" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
        <button type="button" role="checkbox" aria-checked={done} aria-label={done ? "Mark as not done" : "Mark as done"} disabled={!writable || busy || converted}
          onClick={() => run(() => m.update.mutateAsync({ id: item.id, data: { status: done ? "open" : "done" } }))}
          title={converted ? "Follow it up in the task or site issue" : undefined}
          style={{ width: 20, height: 20, marginTop: 1, flexShrink: 0, borderRadius: 6, border: `1.5px solid ${done ? C.green : C.muted}`, background: done ? "rgba(111,220,149,0.18)" : "transparent", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: !writable || converted ? "default" : "pointer", padding: 0 }}>
          {busy ? <Loader2 size={11} className="animate-spin" color={C.muted} /> : done ? <Check size={12} color={C.green} strokeWidth={3} /> : null}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, color: done ? C.muted : C.text, textDecoration: done && !converted ? "line-through" : "none", overflowWrap: "anywhere" }}>{item.title}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 4, fontSize: 11, color: C.muted }}>
            <span>{item.ownerLabel}</span>
            {item.dueDate && <span style={{ color: overdue ? C.red : C.muted }}>· {overdue ? "overdue since" : "due"} {fmtDay(item.dueDate)}</span>}
            {carried && item.meetingTitle && <span>· from {item.meetingCode ?? item.meetingTitle}</span>}
            {linkChip}
          </div>
        </div>
        {carried && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: reviewed ? C.green : C.muted, cursor: canReview ? "pointer" : "default", flexShrink: 0 }}>
            <input type="checkbox" checked={reviewed} disabled={!canReview || busy} data-testid="action-item-reviewed"
              onChange={(e) => run(() => m.review.mutateAsync({ id: item.id, meetingId: meeting.id, reviewed: e.target.checked }))} /> Reviewed
          </label>
        )}
        {writable && !converted && !carried && (
          <button type="button" aria-label="More actions" aria-expanded={mode === "menu"} onClick={() => setMode(mode === "menu" ? "view" : "menu")} disabled={busy}
            style={{ ...smallBtn, minHeight: 26, padding: "0 6px", border: 0, color: C.muted }} data-testid="action-item-menu"><MoreHorizontal size={15} /></button>
        )}
      </div>
      {mode === "menu" && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8, paddingLeft: 30 }}>
          <button type="button" style={smallBtn} onClick={() => setMode("edit")}>Edit</button>
          {!done && canTask && item.ownerKind === "staff" && <button type="button" style={smallBtn} onClick={() => setMode("task")} data-testid="action-item-to-task">Make a task</button>}
          {!done && canIssue && <button type="button" style={smallBtn} data-testid="action-item-to-issue" disabled={busy}
            onClick={() => run(() => m.convert.mutateAsync({ id: item.id, data: { to: "issue" } }), "Site issue raised")}>Make a site issue</button>}
          {item.canDelete && <button type="button" style={{ ...smallBtn, color: C.red, borderColor: "rgba(255,154,143,0.45)" }} onClick={() => setMode("confirmDelete")}>Delete</button>}
        </div>
      )}
      {mode === "confirmDelete" && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8, paddingLeft: 30, fontSize: 12, color: C.muted }}>
          Delete this item?
          <button type="button" style={{ ...smallBtn, color: C.red, borderColor: "rgba(255,154,143,0.45)" }} disabled={busy} data-testid="action-item-delete"
            onClick={() => run(() => m.remove.mutateAsync(item.id), "Action item deleted")}>Delete</button>
          <button type="button" style={smallBtn} onClick={() => setMode("view")} disabled={busy}>Keep</button>
        </div>
      )}
      {mode === "task" && <ToTask item={item} onClose={() => setMode("view")} />}
    </div>
  );
}

function ToTask({ item, onClose }: { item: ActionItemRecord; onClose: () => void }) {
  const firmId = useAuthStore((s) => s.firm?.id ?? "");
  const stagesQ = useProjectStages(firmId, item.projectId);
  const stages = (stagesQ.data ?? []).slice().sort((a, b) => a.order - b.order);
  const suggested = stages.find((s) => s.status === "in_progress") ?? stages.find((s) => s.status !== "completed") ?? stages[0];
  const [stageId, setStageId] = useState("");
  const [priority, setPriority] = useState("normal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const m = useActionItemMutations();
  const chosen = stageId || suggested?.id || "";
  const submit = async () => {
    if (busy || !chosen) return;
    setBusy(true); setError(null);
    try { await m.convert.mutateAsync({ id: item.id, data: { to: "task", stageId: chosen, priority } }); toast("Task created", "success"); onClose(); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gap: 8, marginTop: 8, paddingLeft: 30 }} data-testid="action-item-task-form">
      <div style={{ fontSize: 12, color: C.muted }}>New task for {item.ownerLabel}{item.dueDate ? `, due ${fmtDay(item.dueDate)}` : ""}.</div>
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)", gap: 8 }}>
        <select aria-label="Stage" style={{ ...input, minHeight: 34 }} value={chosen} onChange={(e) => setStageId(e.target.value)} disabled={busy || stagesQ.isLoading}>
          {stagesQ.isLoading && <option>Loading stages…</option>}
          {!stagesQ.isLoading && stages.length === 0 && <option value="">This project has no stages</option>}
          {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Priority" style={{ ...input, minHeight: 34 }} value={priority} onChange={(e) => setPriority(e.target.value)} disabled={busy}>
          <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option>
        </select>
      </div>
      {error && <div role="alert" style={{ fontSize: 12, color: C.red }}>{error}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" style={{ ...smallBtn, background: C.green, color: "#0B0B0B", border: 0 }} onClick={submit} disabled={busy || !chosen} data-testid="action-item-task-create">
          {busy && <Loader2 size={12} className="animate-spin" />}Create task
        </button>
        <button type="button" style={smallBtn} onClick={onClose} disabled={busy}>Back</button>
      </div>
    </div>
  );
}

// ─── Add / edit form ───────────────────────────────────────────────────────────────────────────────────────────────
function ItemForm({ meeting, members, item, onDone }: { meeting: EventRecord; members: Person[]; item?: ActionItemRecord; onDone?: () => void }) {
  const m = useActionItemMutations();
  const [open, setOpen] = useState(!!item);
  const [title, setTitle] = useState(item?.title ?? "");
  const [owner, setOwner] = useState<string>(item ? (item.ownerKind === "staff" ? item.ownerId ?? "" : item.ownerKind) : "");
  const [consultant, setConsultant] = useState(item?.ownerName ?? "");
  const [due, setDue] = useState(item?.dueDate ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind: OwnerKind = owner === "client" ? "client" : owner === "consultant" ? "consultant" : "staff";
  // An item may already be owned by someone who has since left the project: keep them selectable.
  const options = item?.ownerKind === "staff" && item.ownerId && !members.some((p) => p.id === item.ownerId) ? [...members, { id: item.ownerId, name: item.ownerLabel }] : members;
  const valid = !!title.trim() && !!owner;
  const listId = `mt-consultants-${item?.id ?? "new"}`;

  const reset = () => { setTitle(""); setOwner(""); setConsultant(""); setDue(""); setError(null); };
  const submit = async () => {
    if (busy || !valid) return;
    setBusy(true); setError(null);
    const data = { title: title.trim(), ownerKind: kind, ownerId: kind === "staff" ? owner : null, ownerName: kind === "consultant" ? consultant.trim() || null : null, dueDate: due || null };
    try {
      if (item) { await m.update.mutateAsync({ id: item.id, data }); onDone?.(); }
      else { await m.add.mutateAsync({ projectId: meeting.projectId, data: { ...data, meetingId: meeting.id } }); reset(); toast("Action item added", "success"); }
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };

  if (!open) {
    return <button type="button" style={{ ...smallBtn, justifySelf: "start", color: C.green, borderStyle: "dashed" }} onClick={() => setOpen(true)} data-testid="action-item-add"><Plus size={13} /> Add action item</button>;
  }
  return (
    <div style={{ display: "grid", gap: 8, border: `1px dashed ${C.line}`, borderRadius: 10, padding: 10 }} data-testid="action-item-form">
      <input aria-label="What needs doing" style={input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="What needs doing, e.g. Send revised floor plan" autoFocus disabled={busy}
        onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} data-testid="action-item-title" />
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)", gap: 8 }}>
        <select aria-label="Who" style={input} value={owner} onChange={(e) => setOwner(e.target.value)} disabled={busy} data-testid="action-item-owner">
          <option value="">— Who —</option>
          <optgroup label="Team">{options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
          <optgroup label="Outside"><option value="client">Client</option><option value="consultant">Consultant</option></optgroup>
        </select>
        <input aria-label="Due date" type="date" style={input} value={due} onChange={(e) => setDue(e.target.value)} disabled={busy} data-testid="action-item-due" />
      </div>
      {kind === "consultant" && (
        <>
          <input aria-label="Consultant name (optional)" style={input} value={consultant} onChange={(e) => setConsultant(e.target.value)} maxLength={80} placeholder="Consultant name (optional)" list={listId} disabled={busy} />
          <datalist id={listId}>{(meeting.consultants ?? []).map((c) => <option key={c} value={c} />)}</datalist>
        </>
      )}
      {error && <div role="alert" style={{ fontSize: 12, color: C.red }}>{error}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" onClick={submit} disabled={busy || !valid} data-testid="action-item-save"
          style={{ ...smallBtn, background: C.green, color: "#0B0B0B", border: 0, opacity: busy || !valid ? 0.55 : 1, cursor: busy || !valid ? "not-allowed" : "pointer" }}>
          {busy && <Loader2 size={12} className="animate-spin" />}{item ? "Save item" : "Add"}
        </button>
        <button type="button" style={smallBtn} onClick={() => { if (item) onDone?.(); else { reset(); setOpen(false); } }} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

