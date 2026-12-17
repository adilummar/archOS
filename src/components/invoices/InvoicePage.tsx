"use client";
/**
 * One invoice (docs/FIRM_BUSINESS_PLAN.md step 3a). A draft is edited here and issued; an issued invoice is shown as the client gets it,
 * printed or saved as PDF from the browser, and can be cancelled. Admin and Accounts only (finance/layout.tsx and the API).
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { GST_STATES, rupees } from "@/lib/billing";
import { invoiceTotals, MAX_LINES } from "@/lib/invoices";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, inr, messageOf, page, twoColumns } from "@/components/crm/crm-ui";
import { useInvoice, useInvoiceAction, type InvoiceView } from "@/hooks/useInvoices";
import { InvoiceDocument, whitePaper } from "./InvoiceDocument";
import { InvoiceSettingsDialog } from "./InvoiceSettingsDialog";
import { InvoiceMoney } from "@/components/receipts/InvoiceMoney";

/** The firm portal's menu and top bar are not made for paper: printing shows the invoice alone. */
const onlyTheInvoice = "@media print { body * { visibility: hidden !important; } [data-testid=invoice], [data-testid=invoice] * { visibility: visible !important; } [data-testid=invoice] { position: absolute; left: 0; top: 0; width: 100%; } }";
const STATES = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));
const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
const iconButton = { minHeight: 38, width: 34, padding: 0, display: "grid", placeItems: "center", background: "transparent", border: 0, color: C.muted, cursor: "pointer" } as const;
let nextKey = 0;
interface Line { key: number; milestoneId: string | null; expenseId: string | null; description: string; amount: string }

function Problems({ i, firmSlug, onSettings }: { i: InvoiceView; firmSlug: string; onSettings: () => void }) {
  if (!i.problems.length) return null;
  return (
    <div role="status" style={{ ...card, padding: 14, borderColor: C.amber, display: "grid", gap: 6 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: C.amber }}>Before you can issue invoices</div>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: C.text }}>{i.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      {i.canChangeSettings ? (
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button type="button" style={{ ...btn(false), minHeight: 32 }} onClick={onSettings}>Invoice settings</button>
          <Link href={`/${firmSlug}/settings?section=company-details`} style={{ color: C.blue, fontSize: 13, alignSelf: "center" }}>Company Details</Link>
        </div>
      ) : <div style={{ fontSize: 12, color: C.muted }}>Ask an Admin to fill these in.</div>}
    </div>
  );
}

function DraftEditor({ i, firmSlug }: { i: InvoiceView; firmSlug: string }) {
  const router = useRouter();
  const act = useInvoiceAction(i.id);
  const [f, setF] = useState(() => ({ ...i.buyer, invoiceDate: i.invoiceDate, dueDate: i.dueDate, notes: i.notes }));
  const [lines, setLines] = useState<Line[]>(() => i.lines.map((l) => ({ key: ++nextKey, milestoneId: l.milestoneId, expenseId: l.expenseId, description: l.description, amount: String(l.amount) })));
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"issue" | "delete" | null>(null);
  const [settings, setSettings] = useState(false);
  const busy = act.save.isPending || act.issue.isPending || act.remove.isPending;
  const amountOf = (l: Line) => (l.milestoneId ? i.available.find((m) => m.id === l.milestoneId)?.amount ?? num(l.amount)
    : l.expenseId ? i.availableExpenses.find((x) => x.id === l.expenseId)?.amount ?? num(l.amount) : num(l.amount));
  const totals = invoiceTotals(lines.map(amountOf), { gstin: i.seller.gstin, stateCode: i.seller.stateCode, gstRate: i.draftGstRate }, f.stateCode);
  const unused = i.available.filter((m) => !lines.some((l) => l.milestoneId === m.id));
  const unusedExpenses = i.availableExpenses.filter((x) => !lines.some((l) => l.expenseId === x.id));

  const body = () => ({ version: i.version, invoiceDate: f.invoiceDate, dueDate: f.dueDate, notes: f.notes, buyer: { name: f.name, address: f.address, gstin: f.gstin, stateCode: f.stateCode }, lines: lines.map(({ milestoneId, expenseId, description, amount }) => ({ milestoneId, expenseId, description, amount })) });
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return null;
    setError("");
    try { const saved = await act.save.mutateAsync(body()); toast("Draft saved", "success"); return saved; } catch (err) { setError(messageOf(err)); return null; }
  };
  const issue = async () => {
    setConfirm(null);
    setError("");
    try {
      const saved = await act.save.mutateAsync(body());
      const issued = await act.issue.mutateAsync(saved.version);
      toast(`Invoice ${issued.number} issued`, "success");
    } catch (err) { setError(messageOf(err)); }
  };
  const remove = async () => {
    setConfirm(null);
    try { await act.remove.mutateAsync(); toast("Draft deleted", "success"); router.push(`/${firmSlug}/projects/${i.projectId}?tab=payments`); } catch (err) { setError(messageOf(err)); }
  };
  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const setGstin = (gstin: string) => { const g = gstin.toUpperCase().trim(); setF({ ...f, gstin: g, ...(g.length >= 2 && GST_STATES[g.slice(0, 2)] ? { stateCode: g.slice(0, 2) } : {}) }); };

  return (
    <form onSubmit={save} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
      <Problems i={i} firmSlug={firmSlug} onSettings={() => setSettings(true)} />
      <section style={{ ...card, padding: 16, display: "grid", gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: C.text }}>Bill to</h2>
        <div style={twoColumns} className="m-stack">
          <Field label="Client name" htmlFor="b-name"><input id="b-name" style={input} required maxLength={160} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="GSTIN (if registered)" htmlFor="b-gstin"><input id="b-gstin" style={input} maxLength={15} value={f.gstin} onChange={(e) => setGstin(e.target.value)} /></Field>
          <Field label="Address" htmlFor="b-address" wide><textarea id="b-address" rows={2} maxLength={500} style={{ ...input, resize: "vertical" }} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label="State (place of supply)" htmlFor="b-state">
            <select id="b-state" style={input} value={f.stateCode} onChange={(e) => setF({ ...f, stateCode: e.target.value })}>
              <option value="">Same as yours</option>
              {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
        </div>
      </section>
      <section style={{ ...card, padding: 16, display: "grid", gap: 12 }}>
        <div style={twoColumns} className="m-stack">
          <Field label="Invoice date" htmlFor="i-date"><input id="i-date" type="date" style={input} required max={i.today} value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} /></Field>
          <Field label="Due by" htmlFor="i-due"><input id="i-due" type="date" style={input} required min={f.invoiceDate} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        </div>
        <div>
          <div style={label}>Lines</div>
          <div style={{ display: "grid", gap: 8 }}>
            {lines.map((l) => (
              <div key={l.key} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 140px 34px", gap: 8, alignItems: "center" }}>
                <input aria-label="Description" style={input} required maxLength={300} value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} />
                {l.milestoneId || l.expenseId
                  ? <div style={{ fontSize: 13, color: C.text, textAlign: "right" }} title={l.expenseId ? "An approved expense" : "From the payment schedule"}>{inr(amountOf(l))}</div>
                  : <input aria-label="Amount" style={{ ...input, textAlign: "right" }} inputMode="decimal" required value={l.amount} onChange={(e) => setLine(l.key, { amount: e.target.value })} placeholder="Amount" />}
                <button type="button" aria-label={`Remove ${l.description || "line"}`} style={iconButton} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><X size={16} /></button>
              </div>
            ))}
            {!lines.length && <div style={{ fontSize: 13, color: C.muted }}>No lines yet.</div>}
          </div>
          {lines.length < MAX_LINES && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              {unused.length > 0 && (
                <select aria-label="Add a payment of the schedule" style={{ ...input, width: "auto", minWidth: 220 }} value="" onChange={(e) => { const m = unused.find((x) => x.id === e.target.value); if (m) setLines((ls) => [...ls, { key: ++nextKey, milestoneId: m.id, expenseId: null, description: m.name, amount: String(m.amount) }]); }}>
                  <option value="">Add a payment of the schedule…</option>
                  {unused.map((m) => <option key={m.id} value={m.id}>{m.name} ({inr(m.amount)})</option>)}
                </select>
              )}
              {unusedExpenses.length > 0 && (
                <select aria-label="Add an expense to charge" style={{ ...input, width: "auto", minWidth: 220 }} value="" onChange={(e) => { const x = unusedExpenses.find((y) => y.id === e.target.value); if (x) setLines((ls) => [...ls, { key: ++nextKey, milestoneId: null, expenseId: x.id, description: x.label, amount: String(x.amount) }]); }}>
                  <option value="">Expenses to charge ({unusedExpenses.length})…</option>
                  {unusedExpenses.map((x) => <option key={x.id} value={x.id}>{x.label} ({inr(x.amount)})</option>)}
                </select>
              )}
              <button type="button" style={{ ...btn(false), display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => setLines((ls) => [...ls, { key: ++nextKey, milestoneId: null, expenseId: null, description: "", amount: "" }])}><Plus size={14} /> Other line</button>
            </div>
          )}
        </div>
        <div style={{ justifySelf: "end", minWidth: 240, fontSize: 13, color: C.text, display: "grid", gap: 4 }}>
          <Row name="Taxable value" value={rupees(totals.taxable)} />
          {totals.cgst > 0 && <Row name={`CGST ${totals.gstRate / 2}%`} value={rupees(totals.cgst)} />}
          {totals.sgst > 0 && <Row name={`SGST ${totals.gstRate / 2}%`} value={rupees(totals.sgst)} />}
          {totals.igst > 0 && <Row name={`IGST ${totals.gstRate}%`} value={rupees(totals.igst)} />}
          <Row name="Total" value={rupees(totals.total)} strong />
          {!i.seller.gstin && <div style={{ fontSize: 12, color: C.muted }}>No GST: your Company Details have no GSTIN.</div>}
        </div>
        <Field label="Note on the invoice (optional)" htmlFor="i-notes"><textarea id="i-notes" rows={2} maxLength={600} style={{ ...input, resize: "vertical" }} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </section>
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <button type="button" style={btn(false)} disabled={busy} onClick={() => setConfirm("delete")}>Delete draft</button>
        <button type="submit" style={btn(false)} disabled={busy}>{act.save.isPending && !act.issue.isPending ? "Saving…" : "Save draft"}</button>
        <button type="button" style={btn(true)} disabled={busy || i.problems.length > 0 || !lines.length} onClick={() => setConfirm("issue")}>Issue invoice</button>
      </div>
      {confirm === "issue" && (
        <Modal title="Issue this invoice?" onClose={() => setConfirm(null)} busy={busy}>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: C.text }}>It gets the next number of your series and the date {day(f.invoiceDate)}. After that it cannot be changed or deleted, only cancelled. Total {rupees(totals.total)}.</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button><button type="button" style={btn(true)} onClick={issue}>Issue</button></div>
        </Modal>
      )}
      {confirm === "delete" && (
        <Modal title="Delete this draft?" onClose={() => setConfirm(null)} busy={busy}>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: C.text }}>The draft has no number yet, so nothing is lost from your series. Its payments can be billed again.</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={() => setConfirm(null)}>Back</button><button type="button" style={btn(true, true)} onClick={remove}>Delete draft</button></div>
        </Modal>
      )}
      {settings && <InvoiceSettingsDialog firmSlug={firmSlug} onClose={() => setSettings(false)} />}
    </form>
  );
}

function Row({ name, value, strong }: { name: string; value: string; strong?: boolean }) {
  return <div style={{ display: "flex", justifyContent: "space-between", gap: 16, fontWeight: strong ? 600 : 400 }}><span style={{ color: strong ? C.text : C.muted }}>{name}</span><span>{value}</span></div>;
}

function CancelDialog({ i, onClose }: { i: InvoiceView; onClose: () => void }) {
  const act = useInvoiceAction(i.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try { await act.cancel.mutateAsync(reason); toast(`Invoice ${i.number} cancelled`, "success"); onClose(); } catch (err) { setError(messageOf(err)); }
  };
  return (
    <Modal title={`Cancel invoice ${i.number}?`} onClose={onClose} busy={act.cancel.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text }}>It keeps its number and stays in your list, marked cancelled. Its payments can then be billed on a new invoice. Tell your client and your accountant.</p>
        <Field label="Reason" htmlFor="c-reason"><input id="c-reason" style={input} required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: wrong client address" autoFocus /></Field>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={onClose}>Back</button><button type="submit" style={btn(true, true)} disabled={act.cancel.isPending}>Cancel invoice</button></div>
      </form>
    </Modal>
  );
}

export function InvoicePage({ firmSlug, invoiceId }: { firmSlug: string; invoiceId: string }) {
  const q = useInvoice(invoiceId);
  const [cancelling, setCancelling] = useState(false);
  const i = q.data;
  // Browsers offer the page title as the PDF's file name.
  useEffect(() => { if (i?.number) document.title = `Invoice ${i.number.replaceAll("/", "-")}`; }, [i?.number]);
  if (q.isError && !i) return <div style={page}><div role="alert" style={errorBox}>{messageOf(q.error)}</div></div>;
  if (!i) return <div style={page}><div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div></div>;
  const back = `/${firmSlug}/projects/${i.projectId}?tab=payments`;
  return (
    <div style={{ ...page, maxWidth: 900 }} className="print:p-0">
      <style>{whitePaper + onlyTheInvoice}</style>
      <header className="print:hidden" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12 }}><Link href={`/${firmSlug}/finance`} style={{ color: C.muted }}>Finance</Link><span style={{ color: C.muted }}> / </span><Link href={back} style={{ color: C.muted }}>{i.projectName}</Link></div>
          <h2 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 600, color: C.text }}>{i.status === "draft" ? "Draft invoice" : `Invoice ${i.number}`}</h2>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
            {i.status === "draft" ? `Started by ${i.createdBy}` : `Issued ${day(i.issuedAt!)} by ${i.issuedBy}`}
            {i.status === "cancelled" && <span style={{ color: C.red }}>{` · Cancelled ${day(i.cancelledAt!)} by ${i.cancelledBy}: ${i.cancelReason}`}</span>}
          </div>
        </div>
        {i.status !== "draft" && (
          <div style={{ display: "flex", gap: 8 }}>
            {i.status === "issued" && i.money.canCancel && <button type="button" style={btn(false, true)} onClick={() => setCancelling(true)}>Cancel invoice</button>}
            <button type="button" style={btn(true)} onClick={() => window.print()}>Print or save as PDF</button>
          </div>
        )}
      </header>
      <InvoiceMoney i={i} firmSlug={firmSlug} />
      {i.status === "draft" ? <DraftEditor key={i.version} i={i} firmSlug={firmSlug} /> : <InvoiceDocument i={i} />}
      {cancelling && <CancelDialog i={i} onClose={() => setCancelling(false)} />}
    </div>
  );
}
