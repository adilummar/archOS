"use client";
/**
 * Proposals (docs/FIRM_BUSINESS_PLAN.md step 4): every proposal of the firm, newest revision once, with the standard texts and a new proposal
 * for a lead. Admin and Accounts only (crm/proposals/layout.tsx and the API).
 */
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileSignature, Plus } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { canUseCrm } from "@/lib/crm-access";
import { STATUS_LABEL, type ShownStatus } from "@/lib/proposals";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { EmptyState } from "@/components/shared/EmptyState";
import { card, day, errorBox, Field, inr, messageOf, page, td, th } from "@/components/crm/crm-ui";
import { useCreateProposal, useProposals, useProposalSettings, useSaveProposalSettings, type ProposalList, type ProposalSettingsView } from "@/hooks/useProposals";
import { STATUS_COLOR } from "./ProposalPage";

function TextsForm({ data, onClose }: { data: ProposalSettingsView; onClose: () => void }) {
  const s = data.settings;
  const [f, setF] = useState({ ...s, validDays: String(s.validDays) });
  const [error, setError] = useState("");
  const save = useSaveProposalSettings();
  const ro = !data.canEdit;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (ro || save.isPending) return;
    setError("");
    try { await save.mutateAsync({ ...f, validDays: Number(f.validDays) }); toast("Standard texts saved", "success"); onClose(); } catch (err) { setError(messageOf(err)); }
  };
  const area = (k: "scope" | "included" | "excluded" | "terms", title: string) => (
    <Field label={title} htmlFor={`ps-${k}`}><textarea id={`ps-${k}`} style={{ ...input, lineHeight: 1.5 }} rows={4} maxLength={8000} disabled={ro} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>
  );
  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13, color: C.muted }}>These fill in every new proposal. Each proposal can then be changed on its own.</p>
      {area("scope", "Scope of work")}
      {area("included", "Included")}
      {area("excluded", "Not included")}
      {area("terms", "Terms")}
      <Field label="Valid for (days)" htmlFor="ps-days"><input id="ps-days" style={{ ...input, maxWidth: 120 }} inputMode="numeric" disabled={ro} value={f.validDays} onChange={(e) => setF({ ...f, validDays: e.target.value })} /></Field>
      {ro && <div style={{ fontSize: 12, color: C.muted }}>Only an Admin can change these.</div>}
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" style={btn(false)} onClick={onClose}>Close</button>
        {!ro && <button type="submit" style={btn(true)} disabled={save.isPending}>Save</button>}
      </div>
    </form>
  );
}

export function ProposalTextsDialog({ onClose }: { onClose: () => void }) {
  const q = useProposalSettings();
  return (
    <Modal title="Standard proposal texts" onClose={onClose} busy={false} wide>
      {q.isError ? <div role="alert" style={errorBox}>{messageOf(q.error)}</div> : !q.data ? <div style={{ color: C.muted, fontSize: 13 }}>Loading…</div> : <TextsForm data={q.data} onClose={onClose} />}
    </Modal>
  );
}

function NewDialog({ leads, firmSlug, onClose }: { leads: ProposalList["leads"]; firmSlug: string; onClose: () => void }) {
  const router = useRouter();
  const create = useCreateProposal();
  const [leadId, setLeadId] = useState(leads[0]?.id ?? "");
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try { const p = await create.mutateAsync(leadId); router.push(`/${firmSlug}/crm/proposals/${p.id}`); } catch (err) { setError(messageOf(err)); }
  };
  return (
    <Modal title="New proposal" onClose={onClose} busy={create.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        {leads.length ? (
          <Field label="For which lead?" htmlFor="pn-lead">
            <select id="pn-lead" style={input} required value={leadId} onChange={(e) => setLeadId(e.target.value)}>
              {leads.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </Field>
        ) : <p style={{ margin: 0, fontSize: 13, color: C.muted }}>Every open lead already has a proposal. Open a proposal to make a revision, or add a lead first.</p>}
        <div style={{ fontSize: 12, color: C.muted }}>A lead that already has a proposal gets a revision instead, from that proposal.</div>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn(false)} onClick={onClose}>Close</button>
          {leads.length > 0 && <button type="submit" style={btn(true)} disabled={create.isPending || !leadId}>Write proposal</button>}
        </div>
      </form>
    </Modal>
  );
}

const FILTERS: Array<{ key: "open" | "all" | ShownStatus; label: string }> = [
  { key: "open", label: "Draft and sent" }, { key: "accepted", label: "Accepted" }, { key: "expired", label: "Valid date passed" }, { key: "all", label: "All" },
];

export function ProposalsPage({ firmSlug }: { firmSlug: string }) {
  const q = useProposals();
  const leadsOk = useAuthStore((st) => canUseCrm(st.user?.role, st.user?.crmAccess));
  const [dialog, setDialog] = useState<"new" | "texts" | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("open");
  const all = q.data?.proposals ?? [];
  const shown = all.filter((p) => filter === "all" || (filter === "open" ? p.shown === "draft" || p.shown === "sent" : p.shown === filter));
  return (
    <div style={page}>
      <div className="m-wrap" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div>
          {leadsOk && <div style={{ fontSize: 12 }}><Link href={`/${firmSlug}/crm`} style={{ color: C.muted }}>Leads</Link></div>}
          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.text, margin: "4px 0 0" }}>Proposals</h1>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>Fee proposals to leads. Only Admin and Accounts see them.</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" style={btn(false)} onClick={() => setDialog("texts")}>Standard texts</button>
          <button type="button" style={{ ...btn(true), display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => setDialog("new")} disabled={!q.data}><Plus size={15} /> New proposal</button>
        </div>
      </div>
      {q.isError ? <div role="alert" style={errorBox}>{messageOf(q.error)}</div>
        : !q.data ? <div style={{ ...card, padding: 24, color: C.muted, fontSize: 13 }}>Loading proposals…</div>
        : all.length === 0 ? <div style={card}><EmptyState icon={FileSignature} title="No proposals yet" description="Write a fee proposal for a lead: scope, fee and payment schedule. Print it or save it as PDF for your client." action={{ label: "New proposal", onClick: () => setDialog("new") }} /></div>
        : (
          <>
            <div role="group" aria-label="Show" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {FILTERS.map((x) => <button key={x.key} type="button" aria-pressed={filter === x.key} onClick={() => setFilter(x.key)} style={{ ...btn(false), fontWeight: filter === x.key ? 600 : 500, borderColor: filter === x.key ? C.green : C.line, color: filter === x.key ? C.text : C.muted }}>{x.label}</button>)}
            </div>
            {shown.length === 0 ? <div style={{ ...card, padding: 24, color: C.muted, fontSize: 13 }}>No proposal here.</div> : (
              <div style={{ ...card, overflowX: "auto" }}>
                <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr>{["Proposal", "Lead", "Fee", "Status", "Date", "Valid until"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {shown.map((p) => (
                      <tr key={p.id}>
                        <td style={td}>
                          <Link href={`/${firmSlug}/crm/proposals/${p.id}`} style={{ color: C.text, fontWeight: 600 }}>{p.label}</Link>
                          <div style={{ color: C.muted, fontSize: 12, marginTop: 2, overflowWrap: "anywhere" }}>{p.title}</div>
                        </td>
                        <td style={td} data-label="Lead">{p.leadName}</td>
                        <td style={{ ...td, whiteSpace: "nowrap" }} data-label="Fee">{p.fee ? inr(p.fee) : "–"}</td>
                        <td style={{ ...td, color: STATUS_COLOR[p.shown] }} data-label="Status">{STATUS_LABEL[p.shown]}</td>
                        <td style={{ ...td, whiteSpace: "nowrap" }} data-label="Date">{day(p.proposalDate)}</td>
                        <td style={{ ...td, whiteSpace: "nowrap" }} data-label="Valid until">{day(p.validUntil)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      <div style={{ fontSize: 12, color: C.muted }}><span style={label}>How it works</span>Drafts have no number. “Mark as sent” gives PR/yy-yy/0001 R0 and locks it; a change makes R1 with the same number. “Client accepted” marks the lead won, and the project made from it starts with the fee and the payment schedule.</div>
      {dialog === "texts" && <ProposalTextsDialog onClose={() => setDialog(null)} />}
      {dialog === "new" && q.data && <NewDialog leads={q.data.leads} firmSlug={firmSlug} onClose={() => setDialog(null)} />}
    </div>
  );
}
