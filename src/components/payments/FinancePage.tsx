"use client";
/** Finance: what can be billed now, who owes what, what comes soon, and which projects still need a payment schedule. Admin and Accounts only. */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Receipt } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { C } from "@/components/events/EventDialogs";
import { EmptyState } from "@/components/shared/EmptyState";
import { SkeletonCard } from "@/components/shared/Skeleton";
import { card, day, errorBox, inr, messageOf, page, td, th } from "@/components/crm/crm-ui";
import { isLiveStatus } from "@/lib/project-usage";
import { sumAmounts } from "@/lib/payments";
import { usePaymentsOverview, type OverviewPayment, type PaymentsOverview } from "@/hooks/usePayments";
import { Figure, figures } from "./payments-ui";
import { btn } from "@/components/events/EventDialogs";
import { toast } from "@/lib/store/toast.store";
import { useCreateInvoice } from "@/hooks/useInvoices";
import { InvoiceList } from "@/components/invoices/InvoiceList";
import { InvoiceSettingsDialog } from "@/components/invoices/InvoiceSettingsDialog";
import { useReceipts } from "@/hooks/useReceipts";
import { RecordPaymentDialog } from "@/components/receipts/RecordPaymentDialog";
import { ReceiptList, TdsList } from "@/components/receipts/ReceiptLists";
import { useOutstanding } from "@/hooks/useCollections";
import { OutstandingList } from "@/components/collections/OutstandingList";

const STATUS: Record<string, string> = { active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" };
const total = (rows: OverviewPayment[]) => sumAmounts(rows.map((r) => r.amount));
const link = { color: C.text, fontWeight: 600, textDecoration: "none" } as const;
const right = { ...td, textAlign: "right", whiteSpace: "nowrap" } as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}><h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: C.text }}>{title}</h2><div style={{ ...card, overflowX: "auto" }}>{children}</div></section>;
}
function Head({ names }: { names: string[] }) {
  return <thead><tr>{names.map((n) => <th key={n} style={n === "Amount" || n === "Agreed fee" || n === "Ready to bill" ? { ...th, textAlign: "right" } : th}>{n}</th>)}</tr></thead>;
}

function PaymentList({ rows, href, when, empty, bill }: { rows: OverviewPayment[]; href: (projectId: string) => string; when: (r: OverviewPayment) => ReactNode; empty: string; bill?: (r: OverviewPayment) => void }) {
  return (
    <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
      <Head names={["Payment", "Project", "Client", "When", "Amount", ...(bill ? [""] : [])]} />
      <tbody>
        {!rows.length && <tr><td colSpan={bill ? 6 : 5} style={{ ...td, textAlign: "center", color: C.muted }}>{empty}</td></tr>}
        {rows.map((r) => (
          <tr key={r.id}>
            <td style={td}><Link href={href(r.projectId)} style={link}>{r.name}</Link></td>
            <td style={td} data-label="Project">{r.projectName}</td>
            <td style={td} data-label="Client">{r.clientName ?? "–"}</td>
            <td style={{ ...td, color: C.muted }} data-label="When">{when(r)}</td>
            <td style={right} data-label="Amount">{inr(r.amount)}</td>
            {bill && <td style={{ ...td, textAlign: "right" }}>{r.inDraft ? <span style={{ color: C.muted, fontSize: 12 }}>In a draft invoice</span> : <button type="button" style={{ ...btn(false), minHeight: 30, padding: "0 10px", fontSize: 12 }} onClick={() => bill(r)}>Make invoice</button>}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Project = PaymentsOverview["projects"][number];
function scheduleNote(p: Project): ReactNode {
  if (!p.payments) return <span style={{ color: isLiveStatus(p.status) ? C.amber : C.muted }}>Not made yet</span>;
  return <>{p.payments} payment{p.payments === 1 ? "" : "s"}{p.needsPlan > 0 && <span style={{ color: C.red }}>, {p.needsPlan} without a stage or date</span>}</>;
}

export function FinancePage({ firmSlug }: { firmSlug: string }) {
  const firmId = useAuthStore((s) => s.firm?.id) ?? "";
  const q = usePaymentsOverview(firmId);
  const [all, setAll] = useState(false);
  const [settings, setSettings] = useState(false);
  const [recording, setRecording] = useState(false);
  const receipts = useReceipts();
  const owed = useOutstanding();
  const router = useRouter();
  const create = useCreateInvoice();
  const bill = async (r: OverviewPayment) => {
    if (create.isPending) return;
    try {
      const inv = await create.mutateAsync({ projectId: r.projectId, milestoneIds: [r.id] });
      router.push(`/${firmSlug}/finance/invoices/${inv.id}`);
    } catch (err) { toast(messageOf(err), "error"); }
  };
  const href = (id: string) => `/${firmSlug}/projects/${id}?tab=payments`;
  const d = q.data;
  const projects = d?.projects.filter((p) => all || isLiveStatus(p.status) || p.ready > 0) ?? [];
  const missing = d?.projects.filter((p) => isLiveStatus(p.status) && !p.payments).length ?? 0;
  const hidden = (d?.projects.length ?? 0) - projects.length;
  return (
    <div style={page}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 600, color: C.text }}>Finance</h2>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: C.muted }}>The payments agreed with your clients, your invoices and the money received.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href={`/${firmSlug}/finance/costs`} style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Costs by month</Link>
          <button type="button" style={btn(false)} onClick={() => setSettings(true)}>Invoice settings</button>
          {(!d || d.projects.length > 0) && <button type="button" style={btn(true)} disabled={!d} onClick={() => setRecording(true)}>Record payment</button>}
        </div>
      </header>
      {recording && d && <RecordPaymentDialog firmSlug={firmSlug} projects={d.projects.map((p) => ({ id: p.id, name: p.name }))} onClose={() => setRecording(false)} />}
      {settings && <InvoiceSettingsDialog firmSlug={firmSlug} onClose={() => setSettings(false)} />}
      {q.isError && !d && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
      {!d && !q.isError && <div role="status" aria-busy="true" aria-label="Loading finance"><SkeletonCard count={3} height={72} /></div>}
      {d && !d.projects.length && <div style={card}><EmptyState icon={Receipt} title="No projects yet" description="Payments are planned on a project. Make a project first, then open its Payments tab." /></div>}
      {d && d.projects.length > 0 && (
        <>
          <div style={figures}>
            <Figure label="Outstanding" value={inr(owed.data?.total ?? 0)} note={owed.data ? (owed.data.overdue ? <span style={{ color: C.red }}>{inr(owed.data.overdue)} overdue, {owed.data.overdueCount} invoice{owed.data.overdueCount === 1 ? "" : "s"}</span> : "Nothing overdue") : "…"} color={owed.data?.overdue ? C.red : C.text} />
            <Figure label="Ready to bill" value={inr(total(d.ready))} note={`${d.ready.length} payment${d.ready.length === 1 ? "" : "s"}`} color={d.ready.length ? C.green : C.text} />
            <Figure label="Expected in 30 days" value={inr(total(d.soon))} note={`${d.soon.length} payment${d.soon.length === 1 ? "" : "s"}${d.soon.some((r) => r.late) ? `, ${d.soon.filter((r) => r.late).length} late` : ""}`} />
            <Figure label="Without a schedule" value={missing} note="live projects" color={missing ? C.amber : C.text} />
            <Figure label="Received this month" value={inr(receipts.data?.month.received ?? 0)} note={receipts.data ? `${receipts.data.month.count} payment${receipts.data.month.count === 1 ? "" : "s"}${receipts.data.month.tds ? `, plus ${inr(receipts.data.month.tds)} TDS` : ""}` : "…"} />
            <Figure label="Advances held" value={inr(receipts.data?.advances.total ?? 0)} note={receipts.data?.advances.projects.length ? `${receipts.data.advances.projects.length} project${receipts.data.advances.projects.length === 1 ? "" : "s"}` : "Not used on an invoice yet"} color={receipts.data?.advances.total ? C.blue : C.text} />
          </div>
          <Section title="Ready to bill">
            <PaymentList rows={d.ready} href={href} bill={bill} empty="Nothing to bill right now." when={(r) => (r.projectCompleted ? "Project completed" : r.stageName ? `"${r.stageName}" is finished` : `Planned for ${day(r.expectedDate!)}`)} />
          </Section>
          <Section title="Who owes what">
            <OutstandingList firmSlug={firmSlug} data={owed.data} error={owed.error} />
          </Section>
          <Section title="Invoices">
            <InvoiceList firmSlug={firmSlug} />
          </Section>
          <Section title="Payments received">
            <ReceiptList firmSlug={firmSlug} data={receipts.data} error={receipts.error} />
          </Section>
          <Section title="TDS kept back by clients">
            <TdsList firmSlug={firmSlug} />
          </Section>
          <Section title="Expected in the next 30 days">
            <PaymentList rows={d.soon} href={href} empty="No payment has an expected date in the next 30 days." when={(r) => (r.late ? <span style={{ color: C.amber }}>Late: was expected {day(r.expectedDate!)}</span> : day(r.expectedDate!))} />
          </Section>
          <Section title="Projects">
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
              <Head names={["Project", "Client", "Status", "Payment schedule", "Agreed fee", "Ready to bill"]} />
              <tbody>
                {!projects.length && <tr><td colSpan={6} style={{ ...td, textAlign: "center", color: C.muted }}>No live projects.</td></tr>}
                {projects.map((p) => (
                  <tr key={p.id}>
                    <td style={td}><Link href={href(p.id)} style={link}>{p.name}</Link>{p.code && <div style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>{p.code}</div>}</td>
                    <td style={td} data-label="Client">{p.clientName ?? "–"}</td>
                    <td style={td} data-label="Status">{STATUS[p.status] ?? p.status}</td>
                    <td style={td} data-label="Payment schedule">{scheduleNote(p)}</td>
                    <td style={right} data-label="Agreed fee">{p.fee === null ? <span style={{ color: C.muted }}>Not entered</span> : inr(p.fee)}</td>
                    <td style={right} data-label="Ready to bill">{p.ready ? inr(p.ready) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
          {(hidden > 0 || all) && <label style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 32, fontSize: 13, color: C.muted, cursor: "pointer" }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show completed and cancelled projects too</label>}
        </>
      )}
    </div>
  );
}
