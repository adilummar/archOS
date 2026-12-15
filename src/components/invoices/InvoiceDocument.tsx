"use client";
/** The invoice as the client gets it: white paper, printable, "Save as PDF" from the browser's print dialog. Same layout as Super Admin's. */
import { rupees } from "@/lib/billing";
import { invoiceTitle, stateName } from "@/lib/invoices";
import { day } from "@/components/crm/crm-ui";
import type { InvoiceView } from "@/hooks/useInvoices";

/** The app paints headings for its dark theme; on white paper they take the colour of the text around them. */
const ink = { color: "inherit" };
/** Without this the rest of the sheet prints black when the browser prints background colours. */
export const whitePaper = "@media print { html, body { background: #fff !important; color-scheme: light !important; } }";

export function InvoiceDocument({ i }: { i: InvoiceView }) {
  const { seller, buyer, totals } = i;
  const place = buyer.stateCode || seller.stateCode;
  const taxes = [
    { name: "CGST", amount: totals.cgst, rate: totals.gstRate / 2 },
    { name: "SGST", amount: totals.sgst, rate: totals.gstRate / 2 },
    { name: "IGST", amount: totals.igst, rate: totals.gstRate },
  ].filter((t) => t.amount);
  const cell = "py-2 px-3 border-b border-neutral-300";
  const amount = `${cell} text-right whitespace-nowrap`;
  const span = seller.sacCode ? 2 : 1;
  const draft = i.status === "draft";

  return (
    <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="invoice" style={{ fontSize: 13, lineHeight: 1.5 }}>
      {draft && <p className="mb-4 font-bold text-amber-700 uppercase">Draft: not issued yet, no number</p>}
      <div className="flex justify-between gap-6 mb-6 flex-wrap">
        <div className="max-w-sm">
          <h1 className="text-xl font-bold" style={ink}>{seller.legalName || "Your registered name"}</h1>
          <p className="whitespace-pre-line">{seller.address}</p>
          {stateName(seller.stateCode) && <p>{stateName(seller.stateCode)}</p>}
          {seller.gstin && <p>GSTIN: {seller.gstin}</p>}
          {!seller.gstin && seller.pan && <p>PAN: {seller.pan}</p>}
          <p>{[seller.email, seller.phone.replace(/\D/g, "").length >= 6 ? seller.phone : ""].filter(Boolean).join(", ")}</p>
        </div>
        <div className="text-right max-md:text-left">
          <h2 className="text-xl font-bold" style={ink}>{invoiceTitle(seller.gstin)}</h2>
          <p>No. <strong>{i.number ?? "–"}</strong></p>
          <p>Date: {day(i.invoiceDate)}</p>
          <p>Due by: {day(i.dueDate)}</p>
          {i.status === "cancelled" && <p className="font-bold text-red-700">CANCELLED</p>}
        </div>
      </div>
      <div className="mb-6">
        <h3 className="text-xs uppercase" style={ink}>Bill to</h3>
        <p className="font-bold">{buyer.name}</p>
        {buyer.address && <p className="whitespace-pre-line">{buyer.address}</p>}
        {buyer.gstin && <p>GSTIN: {buyer.gstin}</p>}
        {stateName(place) && <p>Place of supply: {stateName(place)}</p>}
        <p>Project: {i.projectName}</p>
      </div>
      <table className="w-full text-left mb-6" style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr className="bg-neutral-100"><th className={cell}>Description</th>{seller.sacCode && <th className={cell}>SAC</th>}<th className={amount}>Amount</th></tr>
        </thead>
        <tbody>
          {i.lines.map((l) => (
            <tr key={l.id}><td className={cell}>{l.description}</td>{seller.sacCode && <td className={cell}>{seller.sacCode}</td>}<td className={amount}>{rupees(l.amount)}</td></tr>
          ))}
          {taxes.length > 0 && <tr><td className={cell} colSpan={span}>Taxable value</td><td className={amount}>{rupees(totals.taxable)}</td></tr>}
          {taxes.map((t) => <tr key={t.name}><td className={cell} colSpan={span}>{t.name} {t.rate}%</td><td className={amount}>{rupees(t.amount)}</td></tr>)}
          <tr className="font-bold"><td className={cell} colSpan={span}>Total</td><td className={amount}>{rupees(totals.total)}</td></tr>
        </tbody>
      </table>
      {i.notes && <p className="whitespace-pre-line mb-4">{i.notes}</p>}
      {i.status !== "cancelled" && seller.paymentNote && (
        <>
          <h3 className="text-xs uppercase" style={ink}>How to pay</h3>
          <p className="whitespace-pre-line mb-4">{seller.paymentNote}</p>
        </>
      )}
      {seller.terms && <p className="whitespace-pre-line text-xs mb-2">{seller.terms}</p>}
      <p className="text-xs text-neutral-600 mt-6">{seller.gstin && "Tax is not payable under reverse charge. "}This invoice was made by computer and needs no signature.</p>
    </article>
  );
}
