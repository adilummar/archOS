"use client";
/** One credit note (docs/FIRM_BUSINESS_PLAN.md step 3b), printed or saved as PDF. It never changes. Admin and Accounts only. */
import { useEffect } from "react";
import Link from "next/link";
import { rupees } from "@/lib/billing";
import { stateName } from "@/lib/invoices";
import { btn, C } from "@/components/events/EventDialogs";
import { day, errorBox, messageOf, page } from "@/components/crm/crm-ui";
import { whitePaper } from "@/components/invoices/InvoiceDocument";
import { useCreditNote, type CreditNoteView } from "@/hooks/useReceipts";

const onlyTheDocument = "@media print { body * { visibility: hidden !important; } [data-testid=credit-note], [data-testid=credit-note] * { visibility: visible !important; } [data-testid=credit-note] { position: absolute; left: 0; top: 0; width: 100%; } }";
const ink = { color: "inherit" };

function CreditNoteDocument({ c }: { c: CreditNoteView }) {
  const { seller: s, buyer, totals } = c;
  const place = buyer.stateCode || s.stateCode;
  const taxes = [
    { name: "CGST", amount: totals.cgst, rate: totals.gstRate / 2 },
    { name: "SGST", amount: totals.sgst, rate: totals.gstRate / 2 },
    { name: "IGST", amount: totals.igst, rate: totals.gstRate },
  ].filter((t) => t.amount);
  const cell = "py-2 px-3 border-b border-neutral-300";
  const amount = `${cell} text-right whitespace-nowrap`;
  return (
    <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="credit-note" style={{ fontSize: 13, lineHeight: 1.5 }}>
      <div className="flex justify-between gap-6 mb-6 flex-wrap">
        <div className="max-w-sm">
          <h1 className="text-xl font-bold" style={ink}>{s.legalName}</h1>
          <p className="whitespace-pre-line">{s.address}</p>
          {stateName(s.stateCode) && <p>{stateName(s.stateCode)}</p>}
          {s.gstin && <p>GSTIN: {s.gstin}</p>}
        </div>
        <div className="text-right max-md:text-left">
          <h2 className="text-xl font-bold" style={ink}>Credit note</h2>
          <p>No. <strong>{c.number}</strong></p>
          <p>Date: {day(c.noteDate)}</p>
          <p>Against invoice {c.invoice.number} of {day(c.invoice.invoiceDate)}</p>
        </div>
      </div>
      <div className="mb-6">
        <h3 className="text-xs uppercase" style={ink}>To</h3>
        <p className="font-bold">{buyer.name}</p>
        {buyer.address && <p className="whitespace-pre-line">{buyer.address}</p>}
        {buyer.gstin && <p>GSTIN: {buyer.gstin}</p>}
        {stateName(place) && <p>Place of supply: {stateName(place)}</p>}
        <p>Project: {c.projectName}</p>
      </div>
      <table className="w-full text-left mb-6" style={{ borderCollapse: "collapse" }}>
        <thead><tr className="bg-neutral-100"><th className={cell}>Reason</th>{s.sacCode && <th className={cell}>SAC</th>}<th className={amount}>Amount</th></tr></thead>
        <tbody>
          <tr><td className={cell}>{c.reason}</td>{s.sacCode && <td className={cell}>{s.sacCode}</td>}<td className={amount}>{rupees(totals.taxable)}</td></tr>
          {taxes.map((t) => <tr key={t.name}><td className={cell} colSpan={s.sacCode ? 2 : 1}>{t.name} {t.rate}%</td><td className={amount}>{rupees(t.amount)}</td></tr>)}
          <tr className="font-bold"><td className={cell} colSpan={s.sacCode ? 2 : 1}>Total credited</td><td className={amount}>{rupees(totals.total)}</td></tr>
        </tbody>
      </table>
      <p className="text-xs text-neutral-600 mt-6">This credit note was made by computer and needs no signature.</p>
    </article>
  );
}

export function CreditNotePage({ firmSlug, creditNoteId }: { firmSlug: string; creditNoteId: string }) {
  const q = useCreditNote(creditNoteId);
  const c = q.data;
  useEffect(() => { if (c?.number) document.title = `Credit note ${c.number.replaceAll("/", "-")}`; }, [c?.number]);
  if (q.isError && !c) return <div style={page}><div role="alert" style={errorBox}>{messageOf(q.error)}</div></div>;
  if (!c) return <div style={page}><div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div></div>;
  return (
    <div style={{ ...page, maxWidth: 900 }} className="print:p-0">
      <style>{whitePaper + onlyTheDocument}</style>
      <header className="print:hidden" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12 }}><Link href={`/${firmSlug}/finance`} style={{ color: C.muted }}>Finance</Link><span style={{ color: C.muted }}> / </span><Link href={`/${firmSlug}/finance/invoices/${c.invoice.id}`} style={{ color: C.muted }}>Invoice {c.invoice.number}</Link></div>
          <h1 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 600, color: C.text }}>Credit note {c.number}</h1>
          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Made {day(c.createdAt)} by {c.createdBy}</div>
        </div>
        <button type="button" style={btn(true)} onClick={() => window.print()}>Print or save as PDF</button>
      </header>
      <CreditNoteDocument c={c} />
    </div>
  );
}
