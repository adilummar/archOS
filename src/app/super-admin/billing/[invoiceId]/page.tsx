"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import { GST_STATES, PAYMENT_METHODS, rupees, type PaymentMethod } from "@/lib/billing";
import { dayText } from "@/lib/subscription";
import type { Invoice } from "@/services/billing.service";
import { ErrorBox, platformRequest, primaryButton } from "@/components/super-admin/platform-ui";

/** The app paints headings for its dark theme; on white paper they take the colour of the text around them. */
const ink = { color: "inherit" };
/** Without this the rest of the sheet prints black when the browser prints background colours. */
const whitePaper = "@media print { html, body { background: #fff !important; color-scheme: light !important; } }";

/** The invoice as the customer gets it. Printing (or "Save as PDF") leaves out the menu and the buttons. */
export default function InvoicePage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = use(params);
  const [i, setInvoice] = useState<Invoice | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    platformRequest<Invoice>(`/api/v1/platform/billing/invoices/${invoiceId}`).then(setInvoice).catch((e) => setError(e.message));
  }, [invoiceId]);
  // Browsers offer the page title as the PDF's file name.
  useEffect(() => { if (i) document.title = `Invoice ${i.number.replaceAll("/", "-")}`; }, [i]);

  if (!i) return error ? <ErrorBox text={error} /> : <p className="text-muted">Loading...</p>;
  const { seller, buyer } = i;
  const place = buyer.stateCode || seller.stateCode;
  const taxes = [
    { name: "CGST", amount: i.cgst, rate: i.gstRate / 2 },
    { name: "SGST", amount: i.sgst, rate: i.gstRate / 2 },
    { name: "IGST", amount: i.igst, rate: i.gstRate },
  ].filter((t) => t.amount);
  const cell = "py-2 px-3 border-b border-neutral-300";
  const amount = `${cell} text-right whitespace-nowrap`;
  const span = seller.sacCode ? 2 : 1;

  return (
    <div className="max-w-3xl print:max-w-none">
      <style>{whitePaper}</style>
      <div className="flex items-center justify-between gap-3 mb-4 print:hidden">
        <Link href={`/super-admin/firms/${i.firmId}`} className="text-accent hover:underline">{i.firmName}</Link>
        <button type="button" onClick={() => window.print()} className={primaryButton}>Print or save as PDF</button>
      </div>
      <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="invoice">
        <div className="flex justify-between gap-6 mb-6 flex-wrap">
          <div className="max-w-sm">
            <h1 className="text-xl font-bold" style={ink}>{seller.legalName}</h1>
            <p>{seller.address}</p>
            <p>{GST_STATES[seller.stateCode]} ({seller.stateCode})</p>
            {seller.gstin && <p>GSTIN: {seller.gstin}</p>}
            <p>{[seller.email, seller.phone].filter(Boolean).join(", ")}</p>
          </div>
          <div className="text-right max-md:text-left">
            <h2 className="text-xl font-bold" style={ink}>{seller.gstin ? "Tax Invoice" : "Invoice"}</h2>
            <p>No. <strong>{i.number}</strong></p>
            <p>Date: {dayText(i.issuedOn)}</p>
            {i.status === "cancelled" && <p className="font-bold text-red-700">CANCELLED</p>}
          </div>
        </div>
        <div className="mb-6">
          <h3 className="text-xs uppercase" style={ink}>Bill to</h3>
          <p className="font-bold">{buyer.name}</p>
          <p className="whitespace-pre-line">{buyer.address}</p>
          {buyer.gstin && <p>GSTIN: {buyer.gstin}</p>}
          <p>Place of supply: {GST_STATES[place]} ({place})</p>
        </div>
        <table className="w-full text-left mb-6">
          <thead>
            <tr className="bg-neutral-100"><th className={cell}>Description</th>{seller.sacCode && <th className={cell}>SAC</th>}<th className={amount}>Amount</th></tr>
          </thead>
          <tbody>
            <tr>
              <td className={cell}>ARCH OS subscription, {i.planName}<br />{dayText(i.startsOn)} to {dayText(i.endsOn)} ({i.months === 1 ? "1 month" : `${i.months} months`})</td>
              {seller.sacCode && <td className={cell}>{seller.sacCode}</td>}
              <td className={amount}>{rupees(i.taxable)}</td>
            </tr>
            {taxes.map((t) => <tr key={t.name}><td className={cell} colSpan={span}>{t.name} {t.rate}%</td><td className={amount}>{rupees(t.amount)}</td></tr>)}
            <tr className="font-bold"><td className={cell} colSpan={span}>Total</td><td className={amount}>{rupees(i.total)}</td></tr>
          </tbody>
        </table>
        {i.status === "paid" && i.paidOn && (
          <p className="mb-2">
            <strong>Paid</strong> on {dayText(i.paidOn)} ({PAYMENT_METHODS[i.method as PaymentMethod]}{i.reference && `, ${i.reference}`})
            {i.amountReceived !== null && i.amountReceived !== i.total && `. Amount received: ${rupees(i.amountReceived)}`}
          </p>
        )}
        {i.status === "unpaid" && seller.paymentNote && (
          <>
            <h3 className="text-xs uppercase" style={ink}>How to pay</h3>
            <p className="whitespace-pre-line mb-2">{seller.paymentNote}</p>
          </>
        )}
        <p className="text-xs text-neutral-600 mt-6">{seller.gstin && "Tax is not payable under reverse charge. "}This invoice was made by computer and needs no signature.</p>
      </article>
      {i.status === "cancelled" && <p className="text-muted mt-3 print:hidden">Cancelled: {i.cancelReason}</p>}
    </div>
  );
}
