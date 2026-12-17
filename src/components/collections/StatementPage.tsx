"use client";
/**
 * A client's statement of account (docs/FIRM_BUSINESS_PLAN.md step 3c): all projects of the client, or one, between two days. Opening balance,
 * each invoice, payment, TDS and credit note with the running balance, and the closing balance. Printable or saved as PDF from the browser.
 * Admin and Accounts only (finance/layout.tsx and the API).
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { rupees } from "@/lib/billing";
import { btn, C, input, label } from "@/components/events/EventDialogs";
import { day, errorBox, messageOf, page } from "@/components/crm/crm-ui";
import { whitePaper } from "@/components/invoices/InvoiceDocument";
import { useStatement, type Statement } from "@/hooks/useCollections";

const onlyTheDocument = "@media print { body * { visibility: hidden !important; } [data-testid=statement], [data-testid=statement] * { visibility: visible !important; } [data-testid=statement] { position: absolute; left: 0; top: 0; width: 100%; } }";
const ink = { color: "inherit" };
/** Positive = the client owes; negative = the firm holds the client's money. */
const balance = (n: number) => (n === 0 ? rupees(0) : n > 0 ? `${rupees(n)} due` : `${rupees(-n)} advance`);
const KIND = { invoice: "Invoice", credit_note: "Credit note", receipt: "Receipt", tds: "TDS" } as const;

function StatementDocument({ s }: { s: Statement }) {
  const cell = "py-2 px-2 border-b border-neutral-300 align-top";
  const amount = `${cell} text-right whitespace-nowrap`;
  const many = !s.projectId && s.projects.length > 1;
  return (
    <article className="bg-white text-neutral-900 p-8 max-md:p-4 rounded-lg print:p-0 print:rounded-none" data-testid="statement" style={{ fontSize: 13, lineHeight: 1.5 }}>
      <div className="flex justify-between gap-6 mb-6 flex-wrap">
        <div className="max-w-sm">
          <h1 className="text-xl font-bold" style={ink}>{s.seller.legalName}</h1>
          <p className="whitespace-pre-line">{s.seller.address}</p>
          {s.seller.gstin && <p>GSTIN: {s.seller.gstin}</p>}
          {(s.seller.phone || s.seller.email) && <p>{[s.seller.phone, s.seller.email].filter(Boolean).join(" · ")}</p>}
        </div>
        <div className="text-right max-md:text-left">
          <h2 className="text-xl font-bold" style={ink}>Statement of account</h2>
          <p>{day(s.from)} to {day(s.to)}</p>
        </div>
      </div>
      <div className="mb-5">
        <div className="text-xs uppercase tracking-wide text-neutral-500">To</div>
        <div className="font-semibold">{s.client.name}</div>
        {s.client.company && s.client.company !== s.client.name && <div>{s.client.company}</div>}
        {s.client.address && <div className="whitespace-pre-line">{s.client.address}</div>}
        {s.client.gstin && <div>GSTIN: {s.client.gstin}</div>}
        <div className="mt-1 text-neutral-600">{s.projectId ? `Project: ${s.projects.find((p) => p.id === s.projectId)?.name ?? ""}` : s.projects.length === 1 ? `Project: ${s.projects[0].name}` : `All projects (${s.projects.length})`}</div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse" style={{ minWidth: 560 }}>
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-neutral-500">
              <th className={cell}>Date</th><th className={cell}>Document</th><th className={cell}>Details</th>
              <th className={`${cell} text-right`}>Invoiced</th><th className={`${cell} text-right`}>Received</th><th className={`${cell} text-right`}>Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr><td className={cell}>{day(s.from)}</td><td className={cell} colSpan={4}>Opening balance</td><td className={amount}>{balance(s.opening)}</td></tr>
            {s.rows.map((r, i) => (
              <tr key={`${r.kind}-${r.id}-${i}`}>
                <td className={cell}>{day(r.date)}</td>
                <td className={cell}>{KIND[r.kind]} {r.number}</td>
                <td className={cell}>{r.text}{many && <div className="text-neutral-500 text-xs">{r.projectName}</div>}</td>
                <td className={amount}>{r.debit ? rupees(r.debit) : ""}</td>
                <td className={amount}>{r.credit ? rupees(r.credit) : ""}</td>
                <td className={amount}>{balance(r.balance)}</td>
              </tr>
            ))}
            {!s.rows.length && <tr><td className={cell} colSpan={6}>Nothing between these dates.</td></tr>}
            <tr className="font-semibold">
              <td className={cell} colSpan={3}>Totals and closing balance</td>
              <td className={amount}>{rupees(s.debit)}</td><td className={amount}>{rupees(s.credit)}</td><td className={amount}>{balance(s.closing)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-neutral-600 text-xs">“Received” includes income tax (TDS) the client deducted and credit notes. A balance marked “advance” is money we hold for you.</p>
    </article>
  );
}

export function StatementPage({ firmSlug }: { firmSlug: string }) {
  const sp = useSearchParams();
  const router = useRouter();
  const q = { client: sp.get("client") ?? "", from: sp.get("from") ?? "", to: sp.get("to") ?? "", projectId: sp.get("projectId") ?? "" };
  const st = useStatement(q);
  const s = st.data;
  const set = (k: "from" | "to" | "projectId", v: string) => {
    const next = new URLSearchParams(sp.toString());
    if (v) next.set(k, v); else next.delete(k);
    router.replace(`/${firmSlug}/finance/statement?${next.toString()}`);
  };
  return (
    <div style={{ ...page, maxWidth: 960 }} className="print:p-0">
      <style>{onlyTheDocument + whitePaper}</style>
      <header className="print:hidden" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <Link href={`/${firmSlug}/finance`} style={{ fontSize: 13, color: C.muted, textDecoration: "none" }}>← Finance</Link>
          <h2 style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 600, color: C.text }}>Statement{s ? `: ${s.client.name}` : ""}</h2>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div><label htmlFor="st-from" style={label}>From</label><input id="st-from" type="date" style={{ ...input, width: "auto" }} value={s?.from ?? q.from} onChange={(e) => set("from", e.target.value)} /></div>
          <div><label htmlFor="st-to" style={label}>To</label><input id="st-to" type="date" style={{ ...input, width: "auto" }} value={s?.to ?? q.to} onChange={(e) => set("to", e.target.value)} /></div>
          {s && s.projects.length > 1 && (
            <div>
              <label htmlFor="st-project" style={label}>Project</label>
              <select id="st-project" style={{ ...input, width: "auto" }} value={q.projectId} onChange={(e) => set("projectId", e.target.value)}>
                <option value="">All projects</option>
                {s.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          <button type="button" style={btn(true)} onClick={() => window.print()} disabled={!s}>Print or save as PDF</button>
        </div>
      </header>
      {!q.client && <div role="alert" style={errorBox}>Open a statement from “Who owes what” on Finance.</div>}
      {st.isError && <div role="alert" style={errorBox}>{messageOf(st.error)}</div>}
      {q.client && !s && !st.isError && <div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div>}
      {s && <StatementDocument s={s} />}
    </div>
  );
}
