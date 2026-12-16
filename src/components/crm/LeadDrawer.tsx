"use client";
/** One lead: details, stage, what happened, the next follow-up, and turning a won lead into a client and a project. */
import { formatDateTimeInTimezone } from "@/lib/timezone";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { btn, C, Footer, input, label, Modal, useSubmit } from "@/components/events/EventDialogs";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { useClientOptions } from "@/hooks/useProjects";
import { useLead, useLeadActions, type LeadDetail, type LeadList, type LeadRecord } from "@/hooks/useCrm";
import { canSeeLeadFee, clientLabel, isOpenStage, LEAD_SOURCES, LEAD_STAGES, LOST_REASONS, NOTE_KINDS, STAGE_LABEL, type LeadStage } from "@/lib/crm";
import { canPropose, STATUS_LABEL as PROPOSAL_STATUS } from "@/lib/proposals";
import { useCreateProposal } from "@/hooks/useProposals";
import { day, DueTag, errorBox, Field, inr, messageOf, TextField, twoColumns, useClientSave } from "./crm-ui";

export function LeadForm({ lead, people, today, firmId, onClose, onSaved }: {
  lead: LeadRecord | null; people: LeadList["people"]; today: string; firmId: string; onClose: () => void; onSaved: (id: string) => void;
}) {
  const me = useAuthStore((s) => s.user);
  const [form, setForm] = useState({
    name: lead?.name ?? "", company: lead?.company ?? "", phone: lead?.phone ?? "", email: lead?.email ?? "", projectType: lead?.projectType ?? "", location: lead?.location ?? "",
    source: lead?.source ?? "referral", expectedFee: lead?.expectedFee?.toString() ?? "", ownerId: lead?.ownerId ?? me?.id ?? "", followUpDate: "", followUpNote: "",
  });
  const { save } = useLeadActions(firmId);
  const { busy, error, run } = useSubmit(async () => {
    const { followUpDate, followUpNote, ...rest } = form;
    const saved = await save.mutateAsync({ ...(lead ? { id: lead.id } : { followUpDate, followUpNote }), ...rest });
    toast(lead ? "Lead saved" : "Lead added", "success");
    onSaved(saved.id);
  }, onClose);
  return (
    <Modal title={lead ? "Edit lead" : "Add lead"} onClose={onClose} busy={busy} wide>
      <form onSubmit={run}>
        <div className="m-stack" style={twoColumns}>
          <TextField form={form} set={setForm} name="name" label="Name" required maxLength={120} autoFocus />
          <TextField form={form} set={setForm} name="company" label="Company" maxLength={120} />
          <TextField form={form} set={setForm} name="phone" label="Phone" inputMode="tel" maxLength={40} />
          <TextField form={form} set={setForm} name="email" label="Email" inputMode="email" maxLength={254} />
          <TextField form={form} set={setForm} name="projectType" label="What they want" placeholder="e.g. Villa, office interior" maxLength={80} />
          <TextField form={form} set={setForm} name="location" label="Location" maxLength={200} />
          <Field label="Came from" htmlFor="crm-source">
            <select id="crm-source" style={input} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value as typeof form.source })}>
              {Object.entries(LEAD_SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {canSeeLeadFee(me?.role ?? "") && <TextField form={form} set={setForm} name="expectedFee" label="Expected fee (₹)" inputMode="decimal" />}
          {people.length > 0 && (
            <Field label="Given to" htmlFor="crm-owner">
              <select id="crm-owner" style={input} value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })}>
                {lead && !people.some((p) => p.id === lead.ownerId) && <option value={lead.ownerId}>{lead.ownerName} (left)</option>}
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          )}
          {!lead && <TextField form={form} set={setForm} name="followUpDate" label="Follow up on" type="date" min={today} />}
          {!lead && form.followUpDate && <TextField form={form} set={setForm} name="followUpNote" label="What to do" placeholder="e.g. Call about the plot" maxLength={200} wide />}
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel={lead ? "Save" : "Add lead"} />
      </form>
    </Modal>
  );
}

export function LostDialog({ lead, firmId, onClose }: { lead: Pick<LeadRecord, "id" | "name">; firmId: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const { post } = useLeadActions(firmId);
  const { busy, error, run } = useSubmit(() => post.mutateAsync({ id: lead.id, action: "stage", stage: "lost", lostReason: reason }), onClose);
  return (
    <Modal title={`Why was ${lead.name} lost?`} onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {LOST_REASONS.map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} style={{ ...btn(false), fontWeight: 500, borderColor: reason === r ? C.green : C.line }}>{r}</button>)}
        </div>
        <Field label="Reason" htmlFor="crm-lost"><input id="crm-lost" style={input} required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Mark as lost" danger />
      </form>
    </Modal>
  );
}

/** Which client is it? Then the New project form opens, filled in. */
function ConvertDialog({ lead, firmId, onClose, onReady }: { lead: LeadDetail; firmId: string; onClose: () => void; onReady: (lead: LeadDetail) => void }) {
  const { data: clients = [] } = useClientOptions(firmId);
  const [choice, setChoice] = useState(lead.matches[0]?.id ?? "new");
  const [other, setOther] = useState("");
  const { post } = useLeadActions(firmId);
  const { busy, run, notice } = useClientSave(async (allowDuplicate) => {
    onReady(await post.mutateAsync({ id: lead.id, action: "client", ...(choice === "new" ? { newClient: true, allowDuplicate } : { clientId: choice === "other" ? other : choice }) }));
  }, onClose);
  const option = (id: string, title: string, sub: string) => (
    <label key={id} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: 12, border: `1px solid ${choice === id ? C.green : C.line}`, borderRadius: 8, cursor: "pointer", color: C.text, fontSize: 13 }}>
      <input type="radio" name="crm-client" checked={choice === id} onChange={() => setChoice(id)} style={{ marginTop: 2 }} />
      <span>{title}<span style={{ display: "block", color: C.muted, fontSize: 12, marginTop: 2 }}>{sub}</span></span>
    </label>
  );
  return (
    <Modal title="Who is the client?" onClose={onClose} busy={busy}>
      <form onSubmit={(e) => { e.preventDefault(); run(false); }}>
        <div style={{ display: "grid", gap: 8 }}>
          {lead.matches.map((m) => option(m.id, m.label, `Already a client, with the same ${m.same}`))}
          {option("new", `New client: ${clientLabel(lead)}`, "Made from the lead's details")}
          {option("other", "Another client", "Choose from your clients")}
          {choice === "other" && (
            <select aria-label="Client" style={input} required value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">Choose…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{clientLabel(c)}</option>)}
            </select>
          )}
        </div>
        {notice}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button type="button" style={btn(false)} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" style={{ ...btn(true), opacity: busy ? 0.6 : 1 }} disabled={busy}>Next: project</button>
        </div>
      </form>
    </Modal>
  );
}

/** Its proposals: Admin and Accounts open them (or write the first); everybody else only reads that one was sent or accepted. */
function LeadProposals({ lead, slug }: { lead: LeadDetail; slug: string }) {
  const router = useRouter();
  const role = useAuthStore((s) => s.user?.role ?? "");
  const create = useCreateProposal();
  const mine = canPropose(role);
  const canWrite = mine && !lead.proposals.length && !lead.project && lead.stage !== "lost";
  if (!lead.proposals.length && !canWrite) return null;
  const write = () => create.mutate(lead.id, { onSuccess: (p) => router.push(`/${slug}/crm/proposals/${p.id}`), onError: (e) => toast(messageOf(e), "error") });
  return (
    <div>
      <div style={label}>Proposal</div>
      {lead.proposals.map((p) => {
        const when = p.acceptedOn ? ` ${day(p.acceptedOn)}` : p.sentDay && p.shown !== "draft" ? `, sent ${day(p.sentDay)}` : "";
        const text = <>{p.label}: {PROPOSAL_STATUS[p.shown]}{when}</>;
        return (
          <div key={p.id} style={{ fontSize: 13, padding: "4px 0", color: p.shown === "superseded" ? C.muted : C.text }}>
            {mine ? <Link href={`/${slug}/crm/proposals/${p.id}`} style={{ color: "inherit" }}>{text}</Link> : text}
          </div>
        );
      })}
      {canWrite && <button type="button" style={{ ...btn(false), width: "100%" }} disabled={create.isPending} onClick={write}>Write proposal</button>}
    </div>
  );
}

function NoteForm({ lead, today, firmId }: { lead: LeadDetail; today: string; firmId: string }) {
  const [kind, setKind] = useState("call");
  const [text, setText] = useState("");
  const [date, setDate] = useState(lead.followUpDate ?? "");
  const [todo, setTodo] = useState(lead.followUpNote);
  const { post } = useLeadActions(firmId);
  const open = isOpenStage(lead.stage);
  const { busy, error, run } = useSubmit(async () => {
    await post.mutateAsync({ id: lead.id, action: "notes", kind, text: text.trim(), ...(open ? { followUpDate: date || null, followUpNote: todo } : {}) });
    setText("");
  }, () => toast("Saved", "success"));
  const unchanged = !text.trim() && (!open || (date === (lead.followUpDate ?? "") && todo === lead.followUpNote));
  return (
    <form onSubmit={run} style={{ display: "grid", gap: 10, padding: 14, border: `1px solid ${C.line}`, borderRadius: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }} role="group" aria-label="What was it?">
        {Object.entries(NOTE_KINDS).map(([k, v]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} style={{ ...btn(false), minHeight: 34, padding: "0 12px", fontWeight: 500, borderColor: kind === k ? C.green : C.line }}>{v}</button>)}
      </div>
      <textarea aria-label="What happened" placeholder="What happened?" rows={2} maxLength={2000} style={input} value={text} onChange={(e) => setText(e.target.value)} />
      {open && (
        <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
          <Field label="Next follow-up" htmlFor="crm-next"><input id="crm-next" type="date" min={today} style={input} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="What to do" htmlFor="crm-todo"><input id="crm-todo" style={input} maxLength={200} value={todo} disabled={!date} onChange={(e) => setTodo(e.target.value)} /></Field>
        </div>
      )}
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div><button type="submit" style={{ ...btn(true), opacity: busy || unchanged ? 0.6 : 1 }} disabled={busy || unchanged}>Save</button></div>
    </form>
  );
}

export function LeadDetails({ id, today, firmId, slug, onEdit, onLost, onGone, onProject, onDialog }: {
  id: string; today: string; firmId: string; slug: string; onEdit: (l: LeadDetail) => void; onLost: (l: LeadDetail) => void; onGone: () => void; onProject: (l: LeadDetail) => void;
  /** A dialog on top is open: Escape must not close the drawer as well. */
  onDialog: (open: boolean) => void;
}) {
  const role = useAuthStore((s) => s.user?.role ?? "");
  const firmTimezone = useAuthStore((s) => s.firm?.timezone || "Asia/Kolkata"); // note times in the firm's zone (CRM-02)
  const canMakeProject = useAuthStore((s) => !!s.firm?.enabledFeatures?.includes("PROJECTS")) && (role === "admin" || role === "team_lead");
  const q = useLead(id);
  const { post, remove } = useLeadActions(firmId);
  const [dialog, setDialog] = useState<"convert" | "delete" | null>(null);
  const show = (d: typeof dialog) => { setDialog(d); onDialog(!!d); };
  if (q.isError) return <div role="alert" style={errorBox}>{messageOf(q.error)}</div>;
  if (!q.data) return <div style={{ color: C.muted, fontSize: 13 }}>Loading…</div>;
  const l = q.data;
  const setStage = (stage: LeadStage) => {
    if (stage === "lost") return onLost(l);
    post.mutate({ id, action: "stage", stage }, { onError: (e) => toast(messageOf(e), "error") });
  };
  const facts: Array<[string, React.ReactNode]> = [
    ["Phone", l.phone && <a href={`tel:${l.phone.replace(/[^+\d]/g, "")}`} style={{ color: C.blue }}>{l.phone}</a>],
    ["Email", l.email && <a href={`mailto:${l.email}`} style={{ color: C.blue, overflowWrap: "anywhere" }}>{l.email}</a>],
    ["Wants", l.projectType], ["Location", l.location], ["Came from", LEAD_SOURCES[l.source]], ["Given to", l.ownerName],
    ...("expectedFee" in l ? [["Expected fee", l.expectedFee ? inr(l.expectedFee) : ""] as [string, React.ReactNode]] : []),
    ["Added", day(l.createdDay)],
  ];
  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div>
        <div style={{ fontSize: 18, fontWeight: 600, color: C.text, overflowWrap: "anywhere" }}>{l.name}</div>
        {l.company && <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{l.company}</div>}
        <div style={{ marginTop: 6 }}><DueTag date={l.followUpDate} today={today} />{l.followUpNote && <span style={{ color: C.text, fontSize: 12 }}> · {l.followUpNote}</span>}</div>
      </div>

      {l.project ? (
        <div style={{ ...errorBox, background: "rgba(111,220,149,0.1)", color: C.green, fontSize: 13 }}>Became the project <Link href={`/${slug}/projects/${l.project.id}`} style={{ color: C.text }}>{l.project.name}</Link></div>
      ) : (
        <div>
          <label style={label} htmlFor="crm-stage">Stage</label>
          <select id="crm-stage" style={input} value={l.stage} disabled={post.isPending} onChange={(e) => setStage(e.target.value as LeadStage)}>
            {LEAD_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
          {l.lostReason && <div style={{ fontSize: 12, color: C.red, marginTop: 6 }}>{l.lostReason}</div>}
          {l.stage === "won" && (canMakeProject
            ? <button type="button" style={{ ...btn(true), marginTop: 10, width: "100%" }} onClick={() => (l.client ? onProject(l) : show("convert"))}>Make the project</button>
            : <div style={{ fontSize: 12, color: C.muted, marginTop: 6 }}>An Admin or Team Lead can make the project now.</div>)}
        </div>
      )}

      <LeadProposals lead={l} slug={slug} />

      <dl style={{ ...twoColumns, margin: 0 }}>
        {facts.map(([k, v]) => <div key={k}><dt style={label}>{k}</dt><dd style={{ margin: 0, fontSize: 13, color: v ? C.text : C.muted }}>{v || "Not entered"}</dd></div>)}
        {l.client && <div><dt style={label}>Client</dt><dd style={{ margin: 0, fontSize: 13, color: C.text }}>{l.client.label}</dd></div>}
      </dl>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" style={btn(false)} onClick={() => onEdit(l)}>Edit details</button>
        {role === "admin" && !l.project && <button type="button" style={{ ...btn(false), color: C.red }} onClick={() => show("delete")} disabled={remove.isPending}>Delete</button>}
      </div>

      <NoteForm key={`${l.stage}|${l.followUpDate}|${l.followUpNote}`} lead={l} today={today} firmId={firmId} />
      <div>
        <div style={label}>What happened</div>
        {l.notes.map((n) => (
          <div key={n.id} style={{ padding: "10px 0", borderBottom: `1px solid ${C.line}` }}>
            <div style={{ fontSize: 13, color: n.kind === "change" ? C.muted : C.text, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{n.kind in NOTE_KINDS && <b>{NOTE_KINDS[n.kind as keyof typeof NOTE_KINDS]}: </b>}{n.text}</div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>{n.by} · {formatDateTimeInTimezone(n.at, firmTimezone)}</div>
          </div>
        ))}
      </div>

      {dialog === "convert" && <ConvertDialog lead={l} firmId={firmId} onClose={() => show(null)} onReady={onProject} />}
      <ConfirmDialog isOpen={dialog === "delete"} title={`Delete ${l.name}?`} description="The lead and its notes are removed. This cannot be undone. A lead that went elsewhere can be marked as lost instead." confirmLabel="Delete" isDestructive
        onCancel={() => show(null)} onConfirm={() => { show(null); remove.mutate(id, { onSuccess: () => { toast("Lead deleted", "success"); onGone(); }, onError: (e) => toast(messageOf(e), "error") }); }} />
    </div>
  );
}
