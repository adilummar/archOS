"use client";
/**
 * One extra work (variation order, docs/FIRM_BUSINESS_PLAN.md step 6). A draft is written here and marked as sent (it gets VO-01 of its
 * project); a sent one is printed or saved as PDF, then the client's answer is recorded or it is withdrawn. Admin and Accounts only
 * (variation-orders/layout.tsx and the API).
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { gstOn } from "@/lib/proposals";
import { DECIDED_HOW, VO_STATUS_LABEL, type VoStatus } from "@/lib/variation-orders";
import { btn, C, input, Modal } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, messageOf, page, twoColumns } from "@/components/crm/crm-ui";
import { whitePaper } from "@/components/invoices/InvoiceDocument";
import { useVariationOrder, useVariationOrderAction, type VoView } from "@/hooks/useVariationOrders";
import { VoDocument, type VoPaper } from "./VoDocument";

const onlyTheVo = "@media print { body * { visibility: hidden !important; } [data-testid=vo], [data-testid=vo] * { visibility: visible !important; } [data-testid=vo] { position: absolute; left: 0; top: 0; width: 100%; } }";
const num = (s: string) => { const v = Number(s.replace(/,/g, "")); return Number.isFinite(v) ? v : 0; };
export const VO_STATUS_COLOR: Record<VoStatus, string> = { draft: C.amber, sent: C.blue, approved: C.green, rejected: C.red, withdrawn: C.muted };

function DraftEditor({ v, firmSlug }: { v: VoView; firmSlug: string }) {
  const router = useRouter();
  const act = useVariationOrderAction(v.id);
  const [f, setF] = useState(() => ({
    title: v.title, voDate: v.voDate, clientName: v.client.name, clientCompany: v.client.company, clientAddress: v.client.address, scope: v.scope,
    fee: v.fee ? String(v.fee) : "", extraDays: v.extraDays ? String(v.extraDays) : "",
  }));
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"send" | "delete" | null>(null);
  const [preview, setPreview] = useState(false);
  const busy = act.save.isPending || act.send.isPending || act.remove.isPending;
  const fee = Math.round(num(f.fee) * 100) / 100;
  const paper: VoPaper = {
    ...v, title: f.title, voDate: f.voDate, client: { name: f.clientName, company: f.clientCompany, address: f.clientAddress }, scope: f.scope,
    fee, gst: gstOn(fee, v.gstRate), extraDays: Math.max(0, Math.floor(num(f.extraDays))),
  };
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return null;
    setError("");
    try { const saved = await act.save.mutateAsync({ ...f, version: v.version }); if (e) toast("Draft saved", "success"); return saved; } catch (err) { setError(messageOf(err)); return null; }
  };
  const send = async () => {
    const saved = await save();
    setConfirm(null);
    if (!saved) return;
    try { const sent = await act.send.mutateAsync(); toast(`Extra work ${sent.label} marked as sent`, "success"); } catch (err) { setError(messageOf(err)); }
  };
  const remove = async () => {
    try { await act.remove.mutateAsync(); toast("Draft deleted", "success"); router.replace(`/${firmSlug}/projects/${v.projectId}?tab=payments`); }
    catch (err) { setError(messageOf(err)); setConfirm(null); }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <form onSubmit={save} style={{ display: "grid", gap: 16 }}>
      {v.problems.length > 0 && (
        <div role="status" style={{ ...card, padding: 14, borderColor: C.amber, display: "grid", gap: 6 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.amber }}>Before it can be sent (as last saved)</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: C.text }}>{v.problems.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}
      <div className="print:hidden" role="group" aria-label="View" style={{ display: "flex", gap: 4 }}>
        {[false, true].map((x) => <button key={String(x)} type="button" aria-pressed={preview === x} onClick={() => setPreview(x)} style={{ ...btn(false), borderColor: preview === x ? C.green : C.line, color: preview === x ? C.text : C.muted }}>{x ? "Preview" : "Write"}</button>)}
      </div>
      {preview ? <VoDocument v={paper} /> : (
        <>
          <div style={{ ...card, padding: 16 }}>
            <div className="m-stack" style={twoColumns}>
              <Field label="Title" htmlFor="vo-title" wide><input id="vo-title" style={input} required maxLength={160} value={f.title} onChange={set("title")} placeholder="For example: Extra floor, revised elevation" /></Field>
              <Field label="Date" htmlFor="vo-date"><input id="vo-date" type="date" style={input} required value={f.voDate} onChange={set("voDate")} /></Field>
              <div />
              <Field label="To (name)" htmlFor="vo-client"><input id="vo-client" style={input} maxLength={160} value={f.clientName} onChange={set("clientName")} /></Field>
              <Field label="Company" htmlFor="vo-company"><input id="vo-company" style={input} maxLength={160} value={f.clientCompany} onChange={set("clientCompany")} /></Field>
              <Field label="Address" htmlFor="vo-address" wide><textarea id="vo-address" style={input} rows={2} maxLength={500} value={f.clientAddress} onChange={set("clientAddress")} /></Field>
            </div>
          </div>
          <div style={{ ...card, padding: 16, display: "grid", gap: 12 }}>
            <Field label="The extra work" htmlFor="vo-scope" wide><textarea id="vo-scope" style={{ ...input, lineHeight: 1.5 }} rows={7} maxLength={8000} value={f.scope} onChange={set("scope")} placeholder="What the client asked for that is outside the agreed scope, and what the firm will do" /></Field>
            <div className="m-stack" style={twoColumns}>
              <Field label="Extra fee (₹), without GST" htmlFor="vo-fee"><input id="vo-fee" style={input} inputMode="decimal" autoComplete="off" value={f.fee} onChange={set("fee")} placeholder="0" /></Field>
              <Field label="Extra days" htmlFor="vo-days"><input id="vo-days" style={input} inputMode="numeric" autoComplete="off" value={f.extraDays} onChange={set("extraDays")} placeholder="0" /></Field>
            </div>
            <div style={{ fontSize: 12, color: C.muted }}>
              {v.gstRate ? `GST ${v.gstRate}% is shown on top (${rupees(gstOn(fee, v.gstRate))}). ` : ""}When the client approves, the fee is added to the agreed fee and to the payment schedule, and the project&apos;s expected end date moves by the extra days.
            </div>
          </div>
        </>
      )}
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div className="print:hidden" style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <button type="button" style={{ ...btn(false), color: C.red, marginRight: "auto" }} onClick={() => setConfirm("delete")} disabled={busy}>Delete draft</button>
        <button type="submit" style={btn(false)} disabled={busy}>{act.save.isPending ? "Saving…" : "Save draft"}</button>
        <button type="button" style={btn(true)} disabled={busy} onClick={() => setConfirm("send")}>Mark as sent</button>
      </div>
      {confirm === "send" && (
        <Modal title="Mark this extra work as sent?" onClose={() => setConfirm(null)} busy={busy}>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: C.text, lineHeight: 1.5 }}>
            It gets the next number of this project (VO-01, VO-02 …) and cannot be changed after that. Send the printed copy or the PDF to your client yourself; the app sends nothing.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button><button type="button" style={btn(true)} onClick={send} disabled={busy}>Mark as sent</button></div>
        </Modal>
      )}
      {confirm === "delete" && (
        <Modal title="Delete this draft?" onClose={() => setConfirm(null)} busy={busy}>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: C.text }}>It has no number yet, so nothing is lost from the project&apos;s series.</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button><button type="button" style={btn(true, true)} onClick={remove} disabled={busy}>Delete draft</button></div>
        </Modal>
      )}
    </form>
  );
}

function DecideDialog({ v, outcome, onClose }: { v: VoView; outcome: "approved" | "rejected"; onClose: () => void }) {
  const act = useVariationOrderAction(v.id);
  const [f, setF] = useState({ decidedOn: v.today, how: "signed", note: "" });
  const [error, setError] = useState("");
  const approve = outcome === "approved";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try { await act.decide.mutateAsync({ outcome, ...f }); toast(approve ? `${v.label} approved: fee, schedule and end date updated` : `${v.label} marked rejected`, "success"); onClose(); } catch (err) { setError(messageOf(err)); }
  };
  const effects = [
    v.fee > 0 && `${rupees(v.fee)} is added to the project's agreed fee (kept in the fee history), and a payment "Extra work ${v.number}" of ${rupees(v.fee)} joins the schedule, ready to bill`,
    v.extraDays > 0 && `the project's expected end date moves ${v.extraDays} day${v.extraDays === 1 ? "" : "s"} later (if it has one)`,
  ].filter(Boolean);
  return (
    <Modal title={approve ? `Client approved ${v.label}?` : `Client rejected ${v.label}?`} onClose={onClose} busy={act.decide.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text, lineHeight: 1.5 }}>
          {approve ? `When you save: ${effects.join("; ")}.` : "Nothing changes on the project."} This cannot be undone.
        </p>
        <div className="m-stack" style={twoColumns}>
          <Field label={approve ? "Approved on" : "Rejected on"} htmlFor="vo-on"><input id="vo-on" type="date" style={input} required min={v.voDate} max={v.today} value={f.decidedOn} onChange={(e) => setF({ ...f, decidedOn: e.target.value })} /></Field>
          <Field label="How" htmlFor="vo-how">
            <select id="vo-how" style={input} value={f.how} onChange={(e) => setF({ ...f, how: e.target.value })}>
              {Object.entries(DECIDED_HOW).map(([k, x]) => <option key={k} value={k}>{x}</option>)}
            </select>
          </Field>
          <Field label="Note (optional)" htmlFor="vo-note" wide><input id="vo-note" style={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={onClose}>Back</button><button type="submit" style={btn(true, !approve)} disabled={act.decide.isPending}>{approve ? "Mark as approved" : "Mark as rejected"}</button></div>
      </form>
    </Modal>
  );
}

function WithdrawDialog({ v, onClose }: { v: VoView; onClose: () => void }) {
  const act = useVariationOrderAction(v.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try { await act.withdraw.mutateAsync(reason); toast(`${v.label} withdrawn`, "success"); onClose(); } catch (err) { setError(messageOf(err)); }
  };
  return (
    <Modal title={`Withdraw ${v.label}?`} onClose={onClose} busy={act.withdraw.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text }}>For extra work the client never answered, or that a new one replaces. Its number stays used. This cannot be undone.</p>
        <Field label="Reason" htmlFor="vo-reason"><input id="vo-reason" style={input} required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={onClose}>Back</button><button type="submit" style={btn(true, true)} disabled={act.withdraw.isPending}>Withdraw</button></div>
      </form>
    </Modal>
  );
}

export function VoPage({ firmSlug, voId }: { firmSlug: string; voId: string }) {
  const q = useVariationOrder(voId);
  const [dialog, setDialog] = useState<"approved" | "rejected" | "withdraw" | null>(null);
  const v = q.data;
  // Browsers offer the page title as the PDF's file name.
  useEffect(() => { if (v?.number) document.title = `${v.number} ${v.projectName}`; }, [v?.number, v?.projectName]);
  if (q.isError && !v) return <div style={page}><div role="alert" style={errorBox}>{messageOf(q.error)}</div></div>;
  if (!v) return <div style={page}><div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div></div>;
  return (
    <div style={{ ...page, maxWidth: 920 }} className="print:p-0">
      <style>{whitePaper + onlyTheVo}</style>
      <header className="print:hidden" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12 }}>
            <Link href={`/${firmSlug}/variation-orders`} style={{ color: C.muted }}>Extra work</Link><span style={{ color: C.muted }}> / </span>
            <Link href={`/${firmSlug}/projects/${v.projectId}?tab=payments`} style={{ color: C.muted }}>{v.projectName}</Link>
          </div>
          <h1 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 600, color: C.text }}>{v.number ? `Extra work ${v.number}` : "Draft extra work"}</h1>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
            <span style={{ color: VO_STATUS_COLOR[v.status] }}>{VO_STATUS_LABEL[v.status]}</span>
            {v.sent && ` · Sent ${day(v.sent.at)} by ${v.sent.by}`}
            {v.decided && ` · ${v.status === "withdrawn" ? "Withdrawn" : v.status === "approved" ? "Approved" : "Rejected"} ${day(v.decided.on)}${v.decided.how ? ` (${DECIDED_HOW[v.decided.how].toLowerCase()})` : ""}, recorded by ${v.decided.by}${v.decided.note ? `: ${v.decided.note}` : ""}`}
          </div>
          {v.status === "approved" && v.fee > 0 && (
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{v.payment ? `In the payment schedule as "${v.payment.name}".` : "Its payment was removed from the schedule later."}</div>
          )}
        </div>
        {v.status !== "draft" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {v.status === "sent" && <>
              <button type="button" style={btn(false)} onClick={() => setDialog("withdraw")}>Withdraw</button>
              <button type="button" style={btn(false)} onClick={() => setDialog("rejected")}>Client rejected</button>
              <button type="button" style={btn(false)} onClick={() => setDialog("approved")}>Client approved</button>
            </>}
            <button type="button" style={btn(true)} onClick={() => window.print()}>Print or save as PDF</button>
          </div>
        )}
      </header>
      {v.status === "draft" ? <DraftEditor key={v.version} v={v} firmSlug={firmSlug} /> : <VoDocument v={v} />}
      {(dialog === "approved" || dialog === "rejected") && <DecideDialog v={v} outcome={dialog} onClose={() => setDialog(null)} />}
      {dialog === "withdraw" && <WithdrawDialog v={v} onClose={() => setDialog(null)} />}
    </div>
  );
}
