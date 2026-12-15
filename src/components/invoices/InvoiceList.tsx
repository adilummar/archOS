"use client";
/** The firm's invoices, or one project's: drafts first, then newest number first. */
import Link from "next/link";
import { C } from "@/components/events/EventDialogs";
import { day, inr, messageOf, td, th } from "@/components/crm/crm-ui";
import { rupees } from "@/lib/billing";
import { useInvoices, type InvoiceListRow } from "@/hooks/useInvoices";

const STATUS: Record<InvoiceListRow["status"], [string, string]> = { draft: ["Draft", C.amber], issued: ["Issued", C.green], cancelled: ["Cancelled", C.muted] };
const right = { ...td, textAlign: "right", whiteSpace: "nowrap" } as const;

export function InvoiceList({ firmSlug, projectId }: { firmSlug: string; projectId?: string }) {
  const q = useInvoices(projectId);
  const rows = q.data ?? [];
  const names = ["Invoice", "Date", ...(projectId ? [] : ["Project"]), "Client", "Total", "Status"];
  return (
    <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead><tr>{names.map((n) => <th key={n} style={n === "Total" ? { ...th, textAlign: "right" } : th}>{n}</th>)}</tr></thead>
      <tbody>
        {q.isError && <tr><td colSpan={names.length} style={{ ...td, color: C.red }}>{messageOf(q.error)}</td></tr>}
        {!q.data && !q.isError && <tr><td colSpan={names.length} style={{ ...td, color: C.muted }}>Loading…</td></tr>}
        {q.data && !rows.length && <tr><td colSpan={names.length} style={{ ...td, textAlign: "center", color: C.muted }}>No invoices yet. Use “Make invoice” on a payment that is ready to bill.</td></tr>}
        {rows.map((r) => {
          // An issued invoice shows how far it is paid (step 3b).
          const [text, color] = r.status === "issued" && r.pay
            ? r.pay.state === "paid" ? ["Paid", C.green] : r.pay.state === "part" ? [`Part paid · ${rupees(r.pay.balance)} due`, C.blue] : ["Unpaid", C.amber]
            : STATUS[r.status];
          return (
            <tr key={r.id}>
              <td style={td}><Link href={`/${firmSlug}/finance/invoices/${r.id}`} style={{ color: C.text, fontWeight: 600, textDecoration: r.status === "cancelled" ? "line-through" : "none" }}>{r.number ?? "Draft"}</Link></td>
              <td style={td} data-label="Date">{day(r.invoiceDate)}</td>
              {!projectId && <td style={td} data-label="Project">{r.projectName}</td>}
              <td style={td} data-label="Client">{r.buyerName}</td>
              <td style={right} data-label="Total">{inr(r.total)}</td>
              <td style={{ ...td, color, fontWeight: 600, fontSize: 12 }} data-label="Status">{text}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
