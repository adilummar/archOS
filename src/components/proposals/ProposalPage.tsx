"use client";
/**
 * One proposal (docs/FIRM_BUSINESS_PLAN.md step 4). A draft is written here and marked as sent; a sent proposal is shown as the client gets
 * it, printed or saved as PDF from the browser, revised (R1, R2) or marked accepted. Admin and Accounts only (crm/proposals/layout.tsx and the API).
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { ACCEPTED_HOW, gstOn, MAX_PAYMENTS, scheduleAmounts, scheduleTotal, STATUS_LABEL, type ShownStatus } from "@/lib/proposals";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, messageOf, page, twoColumns } from "@/components/crm/crm-ui";
import { whitePaper } from "@/components/invoices/InvoiceDocument";
import { useProposal, useProposalAction, type ProposalView } from "@/hooks/useProposals";
import { ProposalDocument, type ProposalPaper } from "./ProposalDocument";

const onlyTheProposal = "@media print { body * { visibility: hidden !important; } [data-testid=proposal], [data-testid=proposal] * { visibility: visible !important; } [data-testid=proposal] { position: absolute; left: 0; top: 0; width: 100%; } }";
const num = (s: string) => { const v = Number(s.replace(/,/g, "")); return Number.isFinite(v) ? v : 0; };
const round2 = (n: number) => Math.round(n * 100) / 100;
const iconButton = { minHeight: 38, width: 34, padding: 0, display: "grid", placeItems: "center", background: "transparent", border: 0, color: C.muted, cursor: "pointer" } as const;
export const STATUS_COLOR: Record<ShownStatus, string> = { draft: C.amber, sent: C.blue, superseded: C.muted, accepted: C.green, expired: C.red };
let nextKey = 0;
interface Part { key: number; name: string; percent: string }

function Revisions({ p, firmSlug }: { p: ProposalView; firmSlug: string }) {
  if (p.revisions.length < 2) return null;
  return (
    <nav aria-label="Revisions" className="print:hidden" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: C.muted }}>
      Revisions:
      {p.revisions.map((r) => (
        <Link key={r.id} href={`/${firmSlug}/crm/proposals/${r.id}`} aria-current={r.id === p.id ? "page" : undefined}
          style={{ padding: "4px 10px", borderRadius: 999, border: `1px solid ${r.id === p.id ? C.green : C.line}`, color: r.id === p.id ? C.text : C.muted, textDecoration: "none" }}>
          {r.label.split(" ").pop()} · <span style={{ color: STATUS_COLOR[r.shown] }}>{STATUS_LABEL[r.shown]}</span>
        </Link>
      ))}
    </nav>
  );
}

function DraftEditor({ p, firmSlug }: { p: ProposalView; firmSlug: string }) {
  const router = useRouter();
  const act = useProposalAction(p.id);
  const [f, setF] = useState(() => ({
    title: p.title, proposalDate: p.proposalDate, validUntil: p.validUntil, clientName: p.client.name, clientCompany: p.client.company, clientAddress: p.client.address,
    scope: p.scope, included: p.included, excluded: p.excluded, terms: p.terms, feeType: p.feeType,
    fee: p.fee ? String(p.fee) : "", constructionCost: p.constructionCost ? String(p.constructionCost) : "", feePercent: p.feePercent ? String(p.feePercent) : "",
  }));
  const [parts, setParts] = useState<Part[]>(() => p.schedule.map((s) => ({ key: ++nextKey, name: s.name, percent: String(s.percent) })));
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"send" | "delete" | null>(null);
  const [preview, setPreview] = useState(false);
  const busy = act.save.isPending || act.send.isPending || act.remove.isPending;

  const fee = f.feeType === "percent" ? round2((num(f.constructionCost) * num(f.feePercent)) / 100) : round2(num(f.fee));
  const schedule = parts.map((s) => ({ name: s.name.trim(), percent: round2(num(s.percent)) }));
  const total = scheduleTotal(schedule);
  const amounts = scheduleAmounts(fee, schedule);
  const paper: ProposalPaper = {
    ...p, title: f.title, proposalDate: f.proposalDate, validUntil: f.validUntil, client: { name: f.clientName, company: f.clientCompany, address: f.clientAddress },
    scope: f.scope, included: f.included, excluded: f.excluded, terms: f.terms, feeType: f.feeType, fee, gst: gstOn(fee, p.gstRate),
    constructionCost: f.feeType === "percent" ? num(f.constructionCost) || null : null, feePercent: f.feeType === "percent" ? num(f.feePercent) || null : null,
    schedule: schedule.map((s, i) => ({ ...s, amount: amounts[i] })),
  };

  const body = () => ({ ...f, version: p.version, schedule: parts.map((s) => ({ name: s.name, percent: s.percent })) });
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return null;
    setError("");
    try { const saved = await act.save.mutateAsync(body()); if (e) toast("Draft saved", "success"); return saved; } catch (err) { setError(messageOf(err)); return null; }
  };
  const send = async () => {
    const saved = await save();
    setConfirm(null);
    if (!saved) return;
    try { const sent = await act.send.mutateAsync(); toast(`Proposal ${sent.label} marked as sent`, "success"); } catch (err) { setError(messageOf(err)); }
  };
  const remove = async () => {
    try { await act.remove.mutateAsync(); toast("Draft deleted", "success"); router.replace(p.revision ? `/${firmSlug}/crm/proposals/${p.revisions.find((r) => r.id !== p.id)?.id ?? ""}` : `/${firmSlug}/crm/proposals`); }
    catch (err) { setError(messageOf(err)); setConfirm(null); }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const area = (k: "scope" | "included" | "excluded" | "terms", title: string, rows: number, hint?: string) => (
    <Field label={title} htmlFor={`pr-${k}`} wide><textarea id={`pr-${k}`} style={{ ...input, lineHeight: 1.5 }} rows={rows} maxLength={8000} value={f[k]} onChange={set(k)} placeholder={hint} /></Field>
  );

  return (
    <form onSubmit={save} style={{ display: "grid", gap: 16 }}>
      {p.problems.length > 0 && (
        <div role="status" style={{ ...card, padding: 14, borderColor: C.amber, display: "grid", gap: 6 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.amber }}>Before it can be sent (as last saved)</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: C.text }}>{p.problems.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      <div className="print:hidden" role="group" aria-label="View" style={{ display: "flex", gap: 4 }}>
        {[false, true].map((v) => <button key={String(v)} type="button" aria-pressed={preview === v} onClick={() => setPreview(v)} style={{ ...btn(false), borderColor: preview === v ? C.green : C.line, color: preview === v ? C.text : C.muted }}>{v ? "Preview" : "Write"}</button>)}
      </div>
      {preview ? <ProposalDocument p={paper} /> : (
        <>
          <div style={{ ...card, padding: 16 }}>
            <div className="m-stack" style={twoColumns}>
              <Field label="Title" htmlFor="pr-title" wide><input id="pr-title" style={input} required maxLength={160} value={f.title} onChange={set("title")} /></Field>
              <Field label="Proposal date" htmlFor="pr-date"><input id="pr-date" type="date" style={input} required value={f.proposalDate} onChange={set("proposalDate")} /></Field>
              <Field label="Valid until" htmlFor="pr-valid"><input id="pr-valid" type="date" style={input} required min={f.proposalDate} value={f.validUntil} onChange={set("validUntil")} /></Field>
              <Field label="To (name)" htmlFor="pr-client"><input id="pr-client" style={input} required maxLength={120} value={f.clientName} onChange={set("clientName")} /></Field>
              <Field label="Company" htmlFor="pr-company"><input id="pr-company" style={input} maxLength={120} value={f.clientCompany} onChange={set("clientCompany")} /></Field>
              <Field label="Address" htmlFor="pr-address" wide><textarea id="pr-address" style={input} rows={2} maxLength={500} value={f.clientAddress} onChange={set("clientAddress")} /></Field>
            </div>
          </div>
          <div style={{ ...card, padding: 16, display: "grid", gap: 12 }}>
            {area("scope", "Scope of work", 6, "What the firm will do: stages, drawings, site visits")}
            <div className="m-stack" style={twoColumns}>
              {area("included", "Included", 5)}
              {area("excluded", "Not included", 5, "For example: structural design, approvals fees, 3D walk-through")}
            </div>
          </div>
          <div style={{ ...card, padding: 16, display: "grid", gap: 12 }}>
            <div role="radiogroup" aria-label="How is the fee worked out?" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {(["fixed", "percent"] as const).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={f.feeType === t} onClick={() => setF({ ...f, feeType: t })}
                  style={{ ...btn(false), fontWeight: 500, borderColor: f.feeType === t ? C.green : C.line, color: f.feeType === t ? C.text : C.muted }}>
                  {t === "fixed" ? "Fixed fee" : "% of construction cost"}
                </button>
              ))}
            </div>
            <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
              {f.feeType === "fixed" ? (
                <Field label="Fee (₹), without GST" htmlFor="pr-fee"><input id="pr-fee" style={input} inputMode="decimal" autoComplete="off" value={f.fee} onChange={set("fee")} /></Field>
              ) : (
                <>
                  <Field label="Estimated construction cost (₹)" htmlFor="pr-cost"><input id="pr-cost" style={input} inputMode="decimal" autoComplete="off" value={f.constructionCost} onChange={set("constructionCost")} /></Field>
                  <Field label="Fee (%)" htmlFor="pr-percent"><input id="pr-percent" style={input} inputMode="decimal" autoComplete="off" value={f.feePercent} onChange={set("feePercent")} /></Field>
                  <div style={{ alignSelf: "end", paddingBottom: 10, fontSize: 13, color: C.text }}>Fee: <b>{rupees(fee)}</b></div>
                </>
              )}
            </div>
            <div style={{ fontSize: 12, color: C.muted }}>{p.gstRate ? `GST ${p.gstRate}% is shown on top (${rupees(gstOn(fee, p.gstRate))}), as in your invoice settings.` : "No GST is shown: your firm has no GSTIN in Company Details."}</div>

            <div style={label}>Payment schedule</div>
            {parts.map((s, i) => (
              <div key={s.key} className="pr-part" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 90px 120px 34px", gap: 8, alignItems: "center" }}>
                <input aria-label={`Payment ${i + 1}`} style={input} maxLength={80} placeholder="For example: Advance, Concept design" value={s.name} onChange={(e) => setParts(parts.map((x) => (x.key === s.key ? { ...x, name: e.target.value } : x)))} />
                <input aria-label={`Share of payment ${i + 1} (%)`} style={input} inputMode="decimal" placeholder="%" value={s.percent} onChange={(e) => setParts(parts.map((x) => (x.key === s.key ? { ...x, percent: e.target.value } : x)))} />
                <span style={{ fontSize: 13, color: C.muted, textAlign: "right" }}>{rupees(amounts[i] ?? 0)}</span>
                <button type="button" aria-label={`Remove payment ${i + 1}`} style={iconButton} onClick={() => setParts(parts.filter((x) => x.key !== s.key))}><X size={15} /></button>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <button type="button" style={{ ...btn(false), display: "inline-flex", alignItems: "center", gap: 6 }} disabled={parts.length >= MAX_PAYMENTS} onClick={() => setParts([...parts, { key: ++nextKey, name: "", percent: total < 100 ? String(round2(100 - total)) : "" }])}><Plus size={14} /> Add payment</button>
              <span style={{ fontSize: 13, color: total === 100 ? C.green : C.amber }}>Total {total}%{total !== 100 ? ", must be 100%" : ""}</span>
            </div>
          </div>
          <div style={{ ...card, padding: 16 }}>{area("terms", "Terms", 5)}</div>
        </>
      )}
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div className="print:hidden" style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <button type="button" style={{ ...btn(false), color: C.red, marginRight: "auto" }} onClick={() => setConfirm("delete")} disabled={busy}>Delete draft</button>
        <button type="submit" style={btn(false)} disabled={busy}>{act.save.isPending ? "Saving…" : "Save draft"}</button>
        <button type="button" style={btn(true)} disabled={busy} onClick={() => setConfirm("send")}>Mark as sent</button>
      </div>
      {confirm === "send" && (
        <Modal title="Mark this proposal as sent?" onClose={() => setConfirm(null)} busy={busy}>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: C.text, lineHeight: 1.5 }}>
            {p.number ? `It becomes ${p.number} R${p.revision} and replaces the revision before it.` : "It gets the next proposal number of the year, as R0."} After that it cannot be changed: a change makes a new revision.
            Send the printed copy or the PDF to your client yourself; the app sends nothing.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button><button type="button" style={btn(true)} onClick={send} disabled={busy}>Mark as sent</button></div>
        </Modal>
      )}
      {confirm === "delete" && (
        <Modal title="Delete this draft?" onClose={() => setConfirm(null)} busy={busy}>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: C.text }}>{p.revision ? "The revisions already sent stay." : "It has no number yet, so nothing is lost from your series."}</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button><button type="button" style={btn(true, true)} onClick={remove} disabled={busy}>Delete draft</button></div>
        </Modal>
      )}
    </form>
  );
}

function AcceptDialog({ p, onClose }: { p: ProposalView; onClose: () => void }) {
  const act = useProposalAction(p.id);
  const [f, setF] = useState({ acceptedOn: p.today, how: "signed", note: "" });
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try { await act.accept.mutateAsync(f); toast(`Proposal ${p.label} accepted. The lead is won`, "success"); onClose(); } catch (err) { setError(messageOf(err)); }
  };
  return (
    <Modal title={`Client accepted ${p.label}?`} onClose={onClose} busy={act.accept.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text, lineHeight: 1.5 }}>
          The lead becomes Won. The project made from it starts with the agreed fee {rupees(p.fee)}, and its payment schedule editor starts with these {p.schedule.length} payments. This cannot be undone.
        </p>
        <div className="m-stack" style={twoColumns}>
          <Field label="Accepted on" htmlFor="pa-on"><input id="pa-on" type="date" style={input} required min={p.proposalDate} max={p.today} value={f.acceptedOn} onChange={(e) => setF({ ...f, acceptedOn: e.target.value })} /></Field>
          <Field label="How" htmlFor="pa-how">
            <select id="pa-how" style={input} value={f.how} onChange={(e) => setF({ ...f, how: e.target.value })}>
              {Object.entries(ACCEPTED_HOW).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Note (optional)" htmlFor="pa-note" wide><input id="pa-note" style={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="For example: signed copy kept in the office file" /></Field>
        </div>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={onClose}>Back</button><button type="submit" style={btn(true)} disabled={act.accept.isPending}>Mark as accepted</button></div>
      </form>
    </Modal>
  );
}

export function ProposalPage({ firmSlug, proposalId }: { firmSlug: string; proposalId: string }) {
  const router = useRouter();
  const isAdmin = useAuthStore((s) => s.user?.role === "admin");
  const q = useProposal(proposalId);
  const act = useProposalAction(proposalId);
  const [accepting, setAccepting] = useState(false);
  const p = q.data;
  // Browsers offer the page title as the PDF's file name.
  useEffect(() => { if (p?.number) document.title = `Proposal ${p.number.replaceAll("/", "-")} R${p.revision}`; }, [p?.number, p?.revision]);
  if (q.isError && !p) return <div style={page}><div role="alert" style={errorBox}>{messageOf(q.error)}</div></div>;
  if (!p) return <div style={page}><div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div></div>;
  const revise = () => act.revise.mutate(undefined, {
    onSuccess: (r) => { toast(`Revision R${r.revision} started`, "success"); router.push(`/${firmSlug}/crm/proposals/${r.id}`); },
    onError: (e) => toast(messageOf(e), "error"),
  });
  const draftRevision = p.status !== "draft" ? p.revisions.find((r) => r.shown === "draft") : undefined;
  return (
    <div style={{ ...page, maxWidth: 920 }} className="print:p-0">
      <style>{whitePaper + onlyTheProposal + "@media (max-width: 640px) { .pr-part { grid-template-columns: minmax(0, 1fr) 70px 34px !important; } .pr-part > span { display: none; } }"}</style>
      <header className="print:hidden" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12 }}>
            <Link href={`/${firmSlug}/crm/proposals`} style={{ color: C.muted }}>Proposals</Link><span style={{ color: C.muted }}> / </span>
            {isAdmin ? <Link href={`/${firmSlug}/crm?lead=${p.leadId}`} style={{ color: C.muted }}>{p.leadName}</Link> : <span style={{ color: C.muted }}>{p.leadName}</span>}
          </div>
          <h2 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 600, color: C.text }}>{p.status === "draft" && !p.number ? "Draft proposal" : `Proposal ${p.label}`}</h2>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
            <span style={{ color: STATUS_COLOR[p.shown] }}>{STATUS_LABEL[p.shown]}</span>
            {p.sent && ` · Sent ${day(p.sent.at)} by ${p.sent.by}`}
            {p.accepted && ` · Accepted ${day(p.accepted.on)} (${ACCEPTED_HOW[p.accepted.how].toLowerCase()}), recorded by ${p.accepted.by}${p.accepted.note ? `: ${p.accepted.note}` : ""}`}
          </div>
        </div>
        {p.status !== "draft" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {draftRevision && <Link href={`/${firmSlug}/crm/proposals/${draftRevision.id}`} style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Open draft {draftRevision.label.split(" ").pop()}</Link>}
            {p.canRevise && <button type="button" style={btn(false)} onClick={revise} disabled={act.revise.isPending}>Make revision R{p.revision + 1}</button>}
            {p.canAccept && <button type="button" style={btn(false)} onClick={() => setAccepting(true)}>Client accepted</button>}
            <button type="button" style={btn(true)} onClick={() => window.print()}>Print or save as PDF</button>
          </div>
        )}
      </header>
      <Revisions p={p} firmSlug={firmSlug} />
      {p.status === "superseded" && <div role="status" style={{ ...errorBox, color: C.amber, background: "rgba(255,195,138,0.1)" }} className="print:hidden">A later revision replaced this one.</div>}
      {p.status === "draft" ? <DraftEditor key={p.version} p={p} firmSlug={firmSlug} /> : <ProposalDocument p={p} />}
      {accepting && <AcceptDialog p={p} onClose={() => setAccepting(false)} />}
    </div>
  );
}
