"use client";
/** Extra work as the client gets it: white paper, printable, "Save as PDF" from the browser's print dialog. Same paper as proposals. */
import { rupees } from "@/lib/billing";
import { stateName } from "@/lib/invoices";
import { day } from "@/components/crm/crm-ui";
import type { VoView } from "@/hooks/useVariationOrders";

const ink = { color: "inherit" };
const muted = { color: "#737373" };

/** The parts a draft editor shows live, before it is saved. */
export type VoPaper = Pick<VoView, "number" | "status" | "title" | "voDate" | "projectName" | "client" | "scope" | "fee" | "extraDays" | "gstRate" | "gst" | "seller" | "decided">;

export function VoDocument({ v }: { v: VoPaper }) {
  const { seller } = v;
  const cell = "py-2 px-3 border-b border-neutral-300";
  const amount = `${cell} text-right whitespace-nowrap`;
  return (
    <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="vo" style={{ fontSize: 13, lineHeight: 1.55 }}>
      {v.status === "draft" && <p className="mb-4 font-bold text-amber-700 uppercase">Draft: not sent yet, no number</p>}
      <div className="flex justify-between gap-6 mb-6 flex-wrap">
        <div className="max-w-sm">
          <h1 className="text-xl font-bold" style={ink}>{seller.legalName || "Your registered name"}</h1>
          <p className="whitespace-pre-line">{seller.address}</p>
          {stateName(seller.stateCode) && <p>{stateName(seller.stateCode)}</p>}
          {seller.gstin && <p>GSTIN: {seller.gstin}</p>}
          <p>{[seller.email, seller.phone.replace(/\D/g, "").length >= 6 ? seller.phone : ""].filter(Boolean).join(", ")}</p>
        </div>
        <div className="text-right max-md:text-left">
          <h2 className="text-xl font-bold" style={ink}>Variation order</h2>
          <p>No. <strong>{v.number ?? "–"}</strong></p>
          <p>Date: {day(v.voDate)}</p>
          <p>Project: {v.projectName}</p>
          {v.status === "approved" && v.decided && <p className="font-bold text-green-800">APPROVED {day(v.decided.on)}</p>}
        </div>
      </div>
      <div className="mb-6">
        <h3 className="text-xs uppercase" style={ink}>To</h3>
        <p className="font-bold">{v.client.name}</p>
        {v.client.company && v.client.company !== v.client.name && <p>{v.client.company}</p>}
        {v.client.address && <p className="whitespace-pre-line">{v.client.address}</p>}
      </div>
      <h2 className="text-lg font-bold mb-4" style={ink}>{v.title}</h2>
      <section className="mb-5" style={{ breakInside: "avoid-page" }}>
        <h3 className="text-xs uppercase tracking-wide mb-1" style={muted}>Extra work, outside the agreed scope</h3>
        <p className="whitespace-pre-line">{v.scope}</p>
      </section>
      <section className="mb-5" style={{ breakInside: "avoid-page" }}>
        <h3 className="text-xs uppercase tracking-wide mb-1" style={muted}>Effect on the fee and the time</h3>
        <table className="w-full text-left mb-2" style={{ borderCollapse: "collapse" }}>
          <tbody>
            <tr className="font-bold"><td className={cell}>Extra fee</td><td className={amount}>{v.fee > 0 ? rupees(v.fee) : "None"}</td></tr>
            {v.fee > 0 && v.gstRate > 0 && <tr><td className={cell}>GST {v.gstRate}% (extra, on the invoice)</td><td className={amount}>{rupees(v.gst)}</td></tr>}
            {v.fee > 0 && v.gstRate > 0 && <tr className="font-bold"><td className={cell}>Extra fee with GST</td><td className={amount}>{rupees(Math.round((v.fee + v.gst) * 100) / 100)}</td></tr>}
            <tr><td className={cell}>Extra time</td><td className={amount}>{v.extraDays ? `${v.extraDays} day${v.extraDays === 1 ? "" : "s"}` : "None"}</td></tr>
          </tbody>
        </table>
        {v.fee > 0 && <p className="text-xs text-neutral-600">Once approved, the extra fee is added to the agreed fee and invoiced separately.</p>}
      </section>
      <div className="grid grid-cols-2 gap-10 mt-12 max-md:grid-cols-1" style={{ breakInside: "avoid-page" }}>
        <div><div className="border-t border-neutral-400 pt-1">For {seller.legalName || "the firm"}</div></div>
        <div><div className="border-t border-neutral-400 pt-1">Approved by {v.client.name || "the client"}: signature and date</div></div>
      </div>
    </article>
  );
}
