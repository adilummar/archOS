"use client";
/** Finance page parts of step 3b: the payments received and the TDS clients kept back in a financial year. Admin and Accounts only. */
import { useState } from "react";
import Link from "next/link";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { METHODS } from "@/lib/receipts";
import { C, input } from "@/components/events/EventDialogs";
import { day, messageOf, td, th } from "@/components/crm/crm-ui";
import { useTdsCertificate, useTdsYear, type ReceiptsOverview } from "@/hooks/useReceipts";

const right = { ...td, textAlign: "right", whiteSpace: "nowrap" } as const;
const fyName = (fy: number) => `${fy}-${String((fy + 1) % 100).padStart(2, "0")}`;

export function ReceiptList({ firmSlug, data, error }: { firmSlug: string; data: ReceiptsOverview | undefined; error: unknown }) {
  const names = ["Receipt", "Date", "Project", "Received from", "Received", "TDS", "Advance left"];
  const rows = data?.rows ?? [];
  return (
    <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead><tr>{names.map((n) => <th key={n} style={["Received", "TDS", "Advance left"].includes(n) ? { ...th, textAlign: "right" } : th}>{n}</th>)}</tr></thead>
      <tbody>
        {!!error && !data && <tr><td colSpan={names.length} style={{ ...td, color: C.red }}>{messageOf(error)}</td></tr>}
        {!data && !error && <tr><td colSpan={names.length} style={{ ...td, color: C.muted }}>Loading…</td></tr>}
        {data && !rows.length && <tr><td colSpan={names.length} style={{ ...td, textAlign: "center", color: C.muted }}>No payments recorded yet. Use “Record payment” when a client pays.</td></tr>}
        {rows.map((r) => (
          <tr key={r.id}>
            <td style={td}>
              <Link href={`/${firmSlug}/finance/receipts/${r.id}`} style={{ color: C.text, fontWeight: 600, textDecoration: r.status === "cancelled" ? "line-through" : "none" }}>{r.number}</Link>
              <div style={{ fontSize: 12, color: C.muted }}>{r.status === "cancelled" ? "Cancelled" : METHODS[r.method] ?? r.method}</div>
            </td>
            <td style={td} data-label="Date">{day(r.receivedOn)}</td>
            <td style={td} data-label="Project">{r.projectName}</td>
            <td style={td} data-label="Received from">{r.payerName}</td>
            <td style={right} data-label="Received">{rupees(r.amount)}</td>
            <td style={right} data-label="TDS">{r.tds ? rupees(r.tds) : "–"}</td>
            <td style={{ ...right, color: r.left > 0 ? C.blue : C.muted }} data-label="Advance left">{r.left > 0 ? rupees(r.left) : "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Per client, the TDS kept back in the year, with a tick for each certificate (Form 16A) received. */
export function TdsList({ firmSlug }: { firmSlug: string }) {
  const [fy, setFy] = useState("");
  const q = useTdsYear(fy);
  const tick = useTdsCertificate();
  const d = q.data;
  const toggle = async (id: string, received: boolean) => {
    try { await tick.mutateAsync({ id, received }); } catch (err) { toast(messageOf(err), "error"); }
  };
  return (
    <div style={{ display: "grid", gap: 10, padding: 14 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <label htmlFor="tds-year" style={{ fontSize: 13, color: C.muted }}>Financial year</label>
        <select id="tds-year" style={{ ...input, width: "auto" }} value={d ? String(d.fy) : fy} onChange={(e) => setFy(e.target.value)}>
          {(d?.years ?? []).map((y) => <option key={y} value={y}>{fyName(y)}</option>)}
        </select>
      </div>
      {q.isError && <div style={{ fontSize: 13, color: C.red }}>{messageOf(q.error)}</div>}
      {d && !d.clients.length && <div style={{ fontSize: 13, color: C.muted }}>No client kept back TDS in {fyName(d.fy)}.</div>}
      {d?.clients.map((c) => (
        <div key={c.payerName} style={{ display: "grid", gap: 4 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, fontWeight: 600, color: C.text }}>
            <span>{c.payerName}{c.missing > 0 && <span style={{ color: C.amber, fontWeight: 400 }}> · {c.missing} certificate{c.missing === 1 ? "" : "s"} missing</span>}</span>
            <span>{rupees(c.total)}</span>
          </div>
          {c.receipts.map((r) => (
            <div key={r.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13, color: C.muted, flexWrap: "wrap" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={r.certificate} disabled={tick.isPending} onChange={(e) => toggle(r.id, e.target.checked)} aria-label={`Certificate received for ${r.number}`} />
                <Link href={`/${firmSlug}/finance/receipts/${r.id}`} style={{ color: C.blue }}>{r.number}</Link> · {day(r.receivedOn)} · {r.projectName}
              </label>
              <span>{rupees(r.tds)}</span>
            </div>
          ))}
        </div>
      ))}
      <div style={{ fontSize: 12, color: C.muted }}>Tick a receipt when the client sends its TDS certificate (Form 16A). Your accountant needs these for the income tax return.</div>
    </div>
  );
}
