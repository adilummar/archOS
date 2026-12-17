"use client";
/**
 * One receipt (docs/FIRM_BUSINESS_PLAN.md step 3b): printed or saved as PDF for the client, the invoices it paid, what is left as an advance,
 * the TDS certificate tick, and cancelling. Admin and Accounts only (finance/layout.tsx and the API).
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { stateName } from "@/lib/invoices";
import { addMoney, METHODS } from "@/lib/receipts";
import { btn, C, input, Modal } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, messageOf, page } from "@/components/crm/crm-ui";
import { whitePaper } from "@/components/invoices/InvoiceDocument";
import { useReceipt, useReceiptAction, type ReceiptView } from "@/hooks/useReceipts";

const onlyTheDocument = "@media print { body * { visibility: hidden !important; } [data-testid=receipt], [data-testid=receipt] * { visibility: visible !important; } [data-testid=receipt] { position: absolute; left: 0; top: 0; width: 100%; } }";
const ink = { color: "inherit" };

function ReceiptDocument({ r }: { r: ReceiptView }) {
  const s = r.seller;
  const cell = "py-2 px-3 border-b border-neutral-300";
  const amount = `${cell} text-right whitespace-nowrap`;
  return (
    <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="receipt" style={{ fontSize: 13, lineHeight: 1.5 }}>
      <div className="flex justify-between gap-6 mb-6 flex-wrap">
        <div className="max-w-sm">
          <h1 className="text-xl font-bold" style={ink}>{s.legalName}</h1>
          <p className="whitespace-pre-line">{s.address}</p>
          {stateName(s.stateCode) && <p>{stateName(s.stateCode)}</p>}
          {s.gstin && <p>GSTIN: {s.gstin}</p>}
          {!s.gstin && s.pan && <p>PAN: {s.pan}</p>}
        </div>
        <div className="text-right max-md:text-left">
          <h2 className="text-xl font-bold" style={ink}>Payment receipt</h2>
          <p>No. <strong>{r.number}</strong></p>
          <p>Date: {day(r.receivedOn)}</p>
          {r.status === "cancelled" && <p className="font-bold text-red-700">CANCELLED</p>}
        </div>
      </div>
      <p className="mb-4">Received from <strong>{r.payerName}</strong> for the project {r.projectName}, by {METHODS[r.method] ?? r.method}{r.reference ? ` (${r.reference})` : ""}.</p>
      <table className="w-full text-left mb-6" style={{ borderCollapse: "collapse" }}>
        <tbody>
          <tr><td className={cell}>Amount received</td><td className={amount}>{rupees(r.amount)}</td></tr>
          {r.tds > 0 && <tr><td className={cell}>Income tax deducted at source (TDS) by the client</td><td className={amount}>{rupees(r.tds)}</td></tr>}
          {r.tds > 0 && <tr className="font-bold"><td className={cell}>Total settled</td><td className={amount}>{rupees(addMoney(r.amount, r.tds))}</td></tr>}
        </tbody>
      </table>
      {r.allocations.length > 0 && (
        <>
          <h3 className="text-xs uppercase" style={ink}>Against invoices</h3>
          <table className="w-full text-left mb-4" style={{ borderCollapse: "collapse" }}>
            <tbody>{r.allocations.map((a) => <tr key={a.invoiceId}><td className={cell}>Invoice {a.number}</td><td className={amount}>{rupees(a.amount)}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {r.status === "issued" && r.left > 0 && <p className="mb-4">Kept as an advance for this project: {rupees(r.left)}</p>}
      {r.note && <p className="whitespace-pre-line mb-4">{r.note}</p>}
      <p className="text-xs text-neutral-600 mt-6">This receipt was made by computer and needs no signature.</p>
    </article>
  );
}

function CancelDialog({ r, onClose }: { r: ReceiptView; onClose: () => void }) {
  const act = useReceiptAction(r.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try { await act.cancel.mutateAsync(reason); toast(`Receipt ${r.number} cancelled`, "success"); onClose(); } catch (err) { setError(messageOf(err)); }
  };
  return (
    <Modal title={`Cancel receipt ${r.number}?`} onClose={onClose} busy={act.cancel.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text }}>It keeps its number and stays in your list, marked cancelled. The invoices it paid will ask for that money again. Use this for a mistake, or a cheque that bounced.</p>
        <Field label="Reason" htmlFor="rc-reason"><input id="rc-reason" style={input} required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: cheque bounced" autoFocus /></Field>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" style={btn(false)} onClick={onClose}>Back</button><button type="submit" style={btn(true, true)} disabled={act.cancel.isPending}>Cancel receipt</button></div>
      </form>
    </Modal>
  );
}

export function ReceiptPage({ firmSlug, receiptId }: { firmSlug: string; receiptId: string }) {
  const q = useReceipt(receiptId);
  const act = useReceiptAction(receiptId);
  const [cancelling, setCancelling] = useState(false);
  const r = q.data;
  useEffect(() => { if (r?.number) document.title = `Receipt ${r.number.replaceAll("/", "-")}`; }, [r?.number]);
  if (q.isError && !r) return <div style={page}><div role="alert" style={errorBox}>{messageOf(q.error)}</div></div>;
  if (!r) return <div style={page}><div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div></div>;
  const tick = async (received: boolean) => {
    try { await act.certificate.mutateAsync(received); toast(received ? "TDS certificate marked as received" : "TDS certificate marked as missing", "success"); } catch (err) { toast(messageOf(err), "error"); }
  };
  return (
    <div style={{ ...page, maxWidth: 900 }} className="print:p-0">
      <style>{whitePaper + onlyTheDocument}</style>
      <header className="print:hidden" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12 }}><Link href={`/${firmSlug}/finance`} style={{ color: C.muted }}>Finance</Link><span style={{ color: C.muted }}> / </span><Link href={`/${firmSlug}/projects/${r.projectId}?tab=payments`} style={{ color: C.muted }}>{r.projectName}</Link></div>
          <h2 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 600, color: C.text }}>Receipt {r.number}</h2>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
            Recorded {day(r.createdAt)} by {r.createdBy}
            {r.status === "cancelled" && <span style={{ color: C.red }}>{` · Cancelled ${day(r.cancelledAt!)} by ${r.cancelledBy}: ${r.cancelReason}`}</span>}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {r.status === "issued" && <button type="button" style={btn(false, true)} onClick={() => setCancelling(true)}>Cancel receipt</button>}
          <button type="button" style={btn(true)} onClick={() => window.print()}>Print or save as PDF</button>
        </div>
      </header>
      {r.tds > 0 && (
        <section className="print:hidden" style={{ ...card, padding: 14, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, color: C.text, cursor: "pointer" }}>
            <input type="checkbox" checked={r.tdsCertificate} disabled={act.certificate.isPending} onChange={(e) => tick(e.target.checked)} />
            TDS certificate (Form 16A) received from the client for {rupees(r.tds)}
          </label>
          {!r.tdsCertificate && <span style={{ fontSize: 12, color: C.amber }}>Still missing: ask the client for it.</span>}
        </section>
      )}
      {r.allocations.length > 0 && (
        <div className="print:hidden" style={{ fontSize: 13, color: C.muted }}>
          Paid invoices: {r.allocations.map((a, k) => <span key={a.invoiceId}>{k > 0 && ", "}<Link href={`/${firmSlug}/finance/invoices/${a.invoiceId}`} style={{ color: C.blue }}>{a.number}</Link></span>)}
        </div>
      )}
      <ReceiptDocument r={r} />
      {cancelling && <CancelDialog r={r} onClose={() => setCancelling(false)} />}
    </div>
  );
}
