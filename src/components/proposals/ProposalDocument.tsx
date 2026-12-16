"use client";
/** The proposal as the client gets it: white paper, printable, "Save as PDF" from the browser's print dialog. Same paper as the invoices. */
import { rupees } from "@/lib/billing";
import { stateName } from "@/lib/invoices";
import { day } from "@/components/crm/crm-ui";
import type { ProposalView } from "@/hooks/useProposals";

const ink = { color: "inherit" };

/** The parts of a proposal a draft editor shows live, before it is saved. */
export type ProposalPaper = Pick<ProposalView,
  "number" | "revision" | "status" | "title" | "proposalDate" | "validUntil" | "client" | "scope" | "included" | "excluded" | "terms"
  | "feeType" | "constructionCost" | "feePercent" | "fee" | "gstRate" | "gst" | "schedule" | "seller" | "accepted">;

function Section({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <section className="mb-5" style={{ breakInside: "avoid-page" }}>
      <h3 className="text-xs uppercase tracking-wide text-neutral-500 mb-1" style={{ color: "#737373" }}>{title}</h3>
      <p className="whitespace-pre-line">{text}</p>
    </section>
  );
}

export function ProposalDocument({ p }: { p: ProposalPaper }) {
  const { seller } = p;
  const cell = "py-2 px-3 border-b border-neutral-300";
  const amount = `${cell} text-right whitespace-nowrap`;
  return (
    <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="proposal" style={{ fontSize: 13, lineHeight: 1.55 }}>
      {p.status === "draft" && <p className="mb-4 font-bold text-amber-700 uppercase">Draft: not sent yet{p.number ? "" : ", no number"}</p>}
      <div className="flex justify-between gap-6 mb-6 flex-wrap">
        <div className="max-w-sm">
          <h1 className="text-xl font-bold" style={ink}>{seller.legalName || "Your registered name"}</h1>
          <p className="whitespace-pre-line">{seller.address}</p>
          {stateName(seller.stateCode) && <p>{stateName(seller.stateCode)}</p>}
          {seller.gstin && <p>GSTIN: {seller.gstin}</p>}
          <p>{[seller.email, seller.phone.replace(/\D/g, "").length >= 6 ? seller.phone : ""].filter(Boolean).join(", ")}</p>
        </div>
        <div className="text-right max-md:text-left">
          <h2 className="text-xl font-bold" style={ink}>Fee proposal</h2>
          <p>No. <strong>{p.number ?? "–"}</strong> R{p.revision}</p>
          <p>Date: {day(p.proposalDate)}</p>
          <p>Valid until: {day(p.validUntil)}</p>
          {p.status === "accepted" && p.accepted && <p className="font-bold text-green-800">ACCEPTED {day(p.accepted.on)}</p>}
        </div>
      </div>
      <div className="mb-6">
        <h3 className="text-xs uppercase" style={ink}>To</h3>
        <p className="font-bold">{p.client.name}</p>
        {p.client.company && p.client.company !== p.client.name && <p>{p.client.company}</p>}
        {p.client.address && <p className="whitespace-pre-line">{p.client.address}</p>}
      </div>
      <h2 className="text-lg font-bold mb-4" style={ink}>{p.title}</h2>
      <Section title="Scope of work" text={p.scope} />
      <Section title="Included" text={p.included} />
      <Section title="Not included" text={p.excluded} />

      <section className="mb-5" style={{ breakInside: "avoid-page" }}>
        <h3 className="text-xs uppercase tracking-wide mb-1" style={{ color: "#737373" }}>Professional fee</h3>
        {p.feeType === "percent" && p.constructionCost && p.feePercent && (
          <p className="mb-2">{p.feePercent}% of the estimated construction cost of {rupees(p.constructionCost)}. The fee follows the final cost.</p>
        )}
        <table className="w-full text-left mb-2" style={{ borderCollapse: "collapse" }}>
          <thead><tr className="bg-neutral-100"><th className={cell}>Payment</th><th className={amount}>Share</th><th className={amount}>Amount</th></tr></thead>
          <tbody>
            {p.schedule.map((s, i) => <tr key={`${s.name}-${i}`}><td className={cell}>{s.name}</td><td className={amount}>{s.percent}%</td><td className={amount}>{rupees(s.amount)}</td></tr>)}
            <tr className="font-bold"><td className={cell} colSpan={2}>Fee</td><td className={amount}>{rupees(p.fee)}</td></tr>
            {p.gstRate > 0 && <tr><td className={cell} colSpan={2}>GST {p.gstRate}% (extra, on each invoice)</td><td className={amount}>{rupees(p.gst)}</td></tr>}
            {p.gstRate > 0 && <tr className="font-bold"><td className={cell} colSpan={2}>Fee with GST</td><td className={amount}>{rupees(Math.round((p.fee + p.gst) * 100) / 100)}</td></tr>}
          </tbody>
        </table>
        <p className="text-xs text-neutral-600">Each payment is invoiced when it falls due.</p>
      </section>

      <Section title="Terms" text={p.terms} />
      <div className="grid grid-cols-2 gap-10 mt-12 max-md:grid-cols-1" style={{ breakInside: "avoid-page" }}>
        <div><div className="border-t border-neutral-400 pt-1">For {seller.legalName || "the firm"}</div></div>
        <div><div className="border-t border-neutral-400 pt-1">Accepted by {p.client.name}: signature and date</div></div>
      </div>
    </article>
  );
}
