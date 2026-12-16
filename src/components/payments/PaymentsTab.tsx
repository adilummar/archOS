"use client";
/** Payments of one project (docs/FIRM_BUSINESS_PLAN.md step 2). Admin and Accounts only (owner, 2026-12-15). Mark paid, and stages held until paid. */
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
import { usePaymentAction, useProjectPayments, type PaymentRow, type ProjectPayments } from "@/hooks/usePayments";
import { Figure, figures, StatusTag, whenText } from "./payments-ui";
import { ScheduleEditor } from "./ScheduleEditor";
import { ProjectVoSection } from "@/components/variation-orders/VoListPage";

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

type Acting = { p: PaymentRow; action: "mark_paid" | "unmark_paid" | "release_hold" };

/** The small form under the table for Mark paid / Undo / Release stage. */
function ActionForm({ projectId, acting, today, onDone }: { projectId: string; acting: Acting; today: string; onDone: () => void }) {
  const act = usePaymentAction(projectId);
  const [on, setOn] = useState(today);
  const [text, setText] = useState("");
  const { p, action } = acting;
  const title = action === "mark_paid" ? `Mark "${p.name}" as paid` : action === "unmark_paid" ? `Take back "paid" from "${p.name}"` : `Release "${p.releasesStageName ?? "the stage"}" before payment`;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (act.isPending) return;
    try {
      await act.mutateAsync(action === "mark_paid" ? { paymentId: p.id, action, on, note: text } : { paymentId: p.id, action, reason: text });
      toast(action === "mark_paid" ? `"${p.name}" marked paid${p.holding ? `. "${p.releasesStageName}" is open for work now` : ""}` : action === "unmark_paid" ? "Paid mark taken back" : "Stage released", "success");
      onDone();
    } catch (err) { toast(messageOf(err), "error"); }
  };
  const field = { padding: "8px 10px", borderRadius: 6, border: `1px solid ${C.line ?? "#2B2B2B"}`, background: "#0D0D0D", color: C.text, fontSize: 13 } as const;
  return (
    <form onSubmit={submit} style={{ ...card, padding: 16, display: "grid", gap: 10 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: C.text }}>{title}</div>
      {action === "release_hold" && <div style={{ fontSize: 12, color: C.amber }}>The team can start this stage now, although the client has not paid. The payment itself stays unpaid.</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
        {action === "mark_paid" && (
          <label style={{ display: "grid", gap: 4, fontSize: 12, color: C.text }}>Paid on
            <input type="date" required max={today} value={on} onChange={(e) => setOn(e.target.value)} style={field} />
          </label>
        )}
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: C.text, flex: "1 1 260px" }}>{action === "mark_paid" ? "Note (optional), e.g. bank transfer reference" : "Reason"}
          <input required={action !== "mark_paid"} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} style={field} />
        </label>
        <button type="submit" style={btn(true)} disabled={act.isPending}>{act.isPending ? "Saving…" : "Confirm"}</button>
        <button type="button" style={btn(false)} disabled={act.isPending} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

const linkButton = { background: "none", border: 0, padding: 0, color: C.blue, fontSize: 12, cursor: "pointer", textAlign: "left" } as const;

export function PaymentsTab({ projectId }: { projectId: string }) {
  const [acting, setActing] = useState<Acting | null>(null);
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
              <thead><tr>{pickable && <th style={{ ...th, width: 36 }}><span className="sr-only">Choose</span></th>}<th style={th}>Payment</th><th style={th}>When</th>{money && <><th style={{ ...th, textAlign: "right" }}>Share</th><th style={{ ...th, textAlign: "right" }}>Amount</th></>}<th style={th}>Status</th>{canEdit && <th style={th}><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    {pickable && <td style={td}>{!p.billing && <input type="checkbox" aria-label={`Put ${p.name} on an invoice`} checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />}</td>}
                    <td style={{ ...td, fontWeight: 600 }}>{p.name}</td>
                    <td style={{ ...td, color: C.muted }} data-label="When">{whenText(p)}
                      {p.releasesStageName && (
                        <div style={{ fontSize: 12, marginTop: 2, color: p.holding ? C.amber : C.muted }}>
                          {p.holding ? `🔒 Holds back "${p.releasesStageName}" until paid` : p.holdRelease ? `"${p.releasesStageName}" released before payment by ${p.holdRelease.by}` : `"${p.releasesStageName}" released (paid)`}
                        </div>
                      )}
                    </td>
                    {money && <><td style={{ ...td, textAlign: "right" }} data-label="Share">{money.fee ? `${Math.round((p.amount! / money.fee) * 1000) / 10}%` : "–"}</td><td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }} data-label="Amount">{inr(p.amount!)}</td></>}
                    <td style={td} data-label="Status"><StatusTag p={p} />{p.invoice && <div><Link href={`/${firmSlug}/finance/invoices/${p.invoice.id}`} style={{ color: C.blue, fontSize: 12 }}>{p.invoice.number ?? "Open draft"}</Link></div>}
                      {p.paidMark && <div style={{ fontSize: 12, color: C.muted }}>Marked paid {day(p.paidMark.on)} by {p.paidMark.by}{p.paidMark.note ? ` · ${p.paidMark.note}` : ""}</div>}</td>
                    {canEdit && (
                      <td style={td} data-label="Actions">
                        <div style={{ display: "grid", gap: 4 }}>
                          {!p.paid && <button type="button" style={linkButton} onClick={() => setActing({ p, action: "mark_paid" })}>Mark paid</button>}
                          {p.paidBy === "marked" && <button type="button" style={linkButton} onClick={() => setActing({ p, action: "unmark_paid" })}>Undo paid</button>}
                          {p.holding && q.data.canReleaseHold && <button type="button" style={{ ...linkButton, color: C.amber }} onClick={() => setActing({ p, action: "release_hold" })}>Release stage now</button>}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {acting && <ActionForm key={`${acting.p.id}-${acting.action}`} projectId={projectId} acting={acting} today={q.data.today} onDone={() => setActing(null)} />}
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
      {money && <ProjectVoSection projectId={projectId} firmSlug={firmSlug} />}
      {money && <FeeHistory history={money.history} />}
    </div>
  );
}
