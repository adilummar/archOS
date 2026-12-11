"use client";
/** Payments of one project (docs/FIRM_BUSINESS_PLAN.md step 2). Admin and Accounts see amounts; the Team Lead gets the same list without them. */
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { toast } from "@/lib/store/toast.store";
import { useCreateInvoice } from "@/hooks/useInvoices";
import { InvoiceList } from "@/components/invoices/InvoiceList";
import { IndianRupee } from "lucide-react";
import { btn, C } from "@/components/events/EventDialogs";
import { EmptyState } from "@/components/shared/EmptyState";
import { card, day, errorBox, inr, messageOf, td, th } from "@/components/crm/crm-ui";
import { sumAmounts } from "@/lib/payments";
import { useProjectPayments, type ProjectPayments } from "@/hooks/usePayments";
import { Figure, figures, StatusTag, whenText } from "./payments-ui";
import { ScheduleEditor } from "./ScheduleEditor";

function FeeHistory({ history }: { history: NonNullable<ProjectPayments["money"]>["history"] }) {
  if (!history.length) return null;
  return (
    <section style={{ ...card, padding: 16 }}>
      <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: C.text }}>Fee history</h3>
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {history.map((h) => (
          <li key={h.id} style={{ padding: "10px 0 0", fontSize: 13, color: C.text }}>
            {h.from === null ? `Fee entered: ${inr(h.to)}` : `${inr(h.from)} to ${inr(h.to)}`}{h.reason && <span style={{ color: C.muted }}>{`. ${h.reason}`}</span>}
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{h.by} · {day(h.at)}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PaymentsTab({ projectId }: { projectId: string }) {
  const q = useProjectPayments(projectId);
  const [editing, setEditing] = useState<ProjectPayments | null>(null); // the version the person started from
  const [picked, setPicked] = useState<string[]>([]);
  const { firmSlug } = useParams<{ firmSlug: string }>();
  const router = useRouter();
  const create = useCreateInvoice();
  const makeInvoice = async () => {
    if (create.isPending) return;
    try {
      const inv = await create.mutateAsync({ projectId, milestoneIds: picked });
      router.push(`/${firmSlug}/finance/invoices/${inv.id}`);
    } catch (err) { toast(messageOf(err), "error"); }
  };
  if (q.isError && !q.data) return <div role="alert" style={errorBox}>{messageOf(q.error)}</div>;
  if (!q.data) return <div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div>;
  const { payments, money, canEdit } = q.data;
  if (editing) return <ScheduleEditor projectId={projectId} data={editing} onClose={() => setEditing(null)} />;

  const ready = payments.filter((p) => p.status === "ready" && p.billing !== "billed");
  const billed = payments.filter((p) => p.billing === "billed");
  const toggle = (id: string) => setPicked((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  const pickable = canEdit && payments.some((p) => !p.billing);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, paddingTop: 20 }}>
      {money && (
        <div style={figures}>
          <Figure label="Agreed fee" value={money.fee ? inr(money.fee) : "Not entered"} note="without GST" />
          <Figure label="Ready to bill" value={inr(sumAmounts(ready.map((p) => p.amount!)))} note={`${ready.length} of ${payments.length} payments`} color={ready.length ? C.green : C.text} />
          <Figure label="Billed" value={inr(sumAmounts(billed.map((p) => p.amount!)))} note={`${billed.length} of ${payments.length} payments`} />
          <Figure label="Still to come" value={inr(sumAmounts(payments.filter((p) => p.status !== "ready" && !p.billing).map((p) => p.amount!)))} />
        </div>
      )}
      {!payments.length ? (
        <div style={card}>
          <EmptyState icon={IndianRupee} title="No payment schedule yet" description={canEdit ? "Divide the agreed fee into payments, for example Advance, Concept, Working drawings and Completion." : "The office has not made one for this project."} action={canEdit ? { label: "Set up payments", onClick: () => setEditing(q.data) } : undefined} />
        </div>
      ) : (
        <>
          <div style={{ ...card, overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{pickable && <th style={{ ...th, width: 36 }}><span className="sr-only">Choose</span></th>}<th style={th}>Payment</th><th style={th}>When</th>{money && <><th style={{ ...th, textAlign: "right" }}>Share</th><th style={{ ...th, textAlign: "right" }}>Amount</th></>}<th style={th}>Status</th></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    {pickable && <td style={td}>{!p.billing && <input type="checkbox" aria-label={`Put ${p.name} on an invoice`} checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />}</td>}
                    <td style={{ ...td, fontWeight: 600 }}>{p.name}</td>
                    <td style={{ ...td, color: C.muted }} data-label="When">{whenText(p)}</td>
                    {money && <><td style={{ ...td, textAlign: "right" }} data-label="Share">{money.fee ? `${Math.round((p.amount! / money.fee) * 1000) / 10}%` : "–"}</td><td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }} data-label="Amount">{inr(p.amount!)}</td></>}
                    <td style={td} data-label="Status"><StatusTag p={p} />{p.invoice && <div><Link href={`/${firmSlug}/finance/invoices/${p.invoice.id}`} style={{ color: C.blue, fontSize: 12 }}>{p.invoice.number ?? "Open draft"}</Link></div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" style={btn(true)} disabled={create.isPending} onClick={makeInvoice}>{picked.length ? `Make invoice (${picked.length})` : "New invoice"}</button>
              <button type="button" style={btn(false)} onClick={() => setEditing(q.data)}>Edit schedule</button>
              {!picked.length && <span style={{ alignSelf: "center", fontSize: 12, color: C.muted }}>Tick the payments to bill, or start an invoice with other lines.</span>}
            </div>
          )}
        </>
      )}
      {money && (
        <section style={{ display: "grid", gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: C.text }}>Invoices</h3>
          <div style={{ ...card, overflowX: "auto" }}><InvoiceList firmSlug={firmSlug} projectId={projectId} /></div>
        </section>
      )}
      {money && <FeeHistory history={money.history} />}
    </div>
  );
}
