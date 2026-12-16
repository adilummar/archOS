"use client";
/**
 * Costs of one project (docs/FIRM_BUSINESS_PLAN.md step 5). Admin and Accounts: expenses and consultant payments. Admin only: staff time
 * (hours from task timers x each person's cost rate today, from Settings) and the profit, on what was billed so far and on the agreed fee.
 */
import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { toast } from "@/lib/store/toast.store";
import { btn, C, Footer, input, Modal, useSubmit } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, inr, messageOf, td, th, twoColumns } from "@/components/crm/crm-ui";
import { Figure, figures } from "@/components/payments/payments-ui";
import { useConsultantPaymentAction, useProjectCosts, type ProjectCosts } from "@/hooks/useExpenses";
import { ExpenseDialogs, ExpenseTable, type ExpenseDialogState } from "./ExpensesPage";

const small = { ...btn(false), minHeight: 30, padding: "0 10px", fontSize: 12 } as const;
const h2 = { margin: 0, fontSize: 15, fontWeight: 600, color: C.text } as const;
const right = { ...td, textAlign: "right", whiteSpace: "nowrap" } as const;
const margin = (m: number | null) => (m === null ? "" : `${m}% of it`);

function ConsultantDialog({ projectId, costs, onClose }: { projectId: string; costs: ProjectCosts; onClose: () => void }) {
  const act = useConsultantPaymentAction(projectId);
  const [f, setF] = useState({ contractorId: "", payee: "", paidOn: costs.today, amount: "", note: "" });
  const { busy, error, run } = useSubmit(() => act.add.mutateAsync(f), () => { toast("Consultant payment recorded", "success"); onClose(); });
  const pick = (id: string) => setF({ ...f, contractorId: id, payee: costs.contractors.find((c) => c.id === id)?.name ?? f.payee });
  return (
    <Modal title="Record a consultant payment" onClose={onClose} busy={busy}>
      <form onSubmit={run} style={{ display: "grid", gap: 12 }}>
        <div style={twoColumns} className="m-stack">
          {costs.contractors.length > 0 && (
            <Field label="Consultant of the project" htmlFor="c-who" wide>
              <select id="c-who" style={input} value={f.contractorId} onChange={(e) => pick(e.target.value)}>
                <option value="">Somebody else</option>
                {costs.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Paid to" htmlFor="c-payee" wide><input id="c-payee" style={input} required maxLength={120} value={f.payee} onChange={(e) => setF({ ...f, payee: e.target.value })} /></Field>
          <Field label="Paid on" htmlFor="c-day"><input id="c-day" type="date" style={input} required max={costs.today} value={f.paidOn} onChange={(e) => setF({ ...f, paidOn: e.target.value })} /></Field>
          <Field label="Amount (₹)" htmlFor="c-amount"><input id="c-amount" style={input} inputMode="decimal" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Note (optional)" htmlFor="c-note" wide><input id="c-note" style={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="For example: structural drawings, first part" /></Field>
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Record" />
      </form>
    </Modal>
  );
}

function Profit({ p }: { p: NonNullable<ProjectCosts["profit"]> }) {
  const { firmSlug } = useParams<{ firmSlug: string }>();
  return (
    <>
      <div style={figures}>
        <Figure label="Fee agreed" value={p.fee === null ? "Not set" : inr(p.fee)} />
        <Figure label="Billed so far" value={inr(p.billed)} note={`Without GST. Received ${inr(p.received)}`} />
        <Figure label="Costs so far" value={inr(p.onBilled.costs)} note={`Staff ${inr(p.staffCost)}`} />
        <Figure label="Profit on what was billed" value={inr(p.onBilled.profit)} note={margin(p.onBilled.margin)} color={p.onBilled.profit < 0 ? C.red : C.green} />
        {p.onFee && <Figure label="Profit on the fee, if costs stop here" value={inr(p.onFee.profit)} note={margin(p.onFee.margin)} color={p.onFee.profit < 0 ? C.red : C.text} />}
      </div>
      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={h2}>Staff time</h2>
        {p.noRate.length > 0 && (
          <div role="status" style={{ ...card, padding: 12, borderColor: C.amber, fontSize: 13, color: C.text }}>
            No cost rate for {p.noRate.join(", ")}: their hours count as ₹0. <Link href={`/${firmSlug}/settings`} style={{ color: C.blue }}>Set it in Settings</Link>.
          </div>
        )}
        <div style={{ ...card, overflowX: "auto" }}>
          <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Person</th><th style={{ ...th, textAlign: "right" }}>Hours</th><th style={{ ...th, textAlign: "right" }}>Rate per hour</th><th style={{ ...th, textAlign: "right" }}>Cost</th></tr></thead>
            <tbody>
              {!p.staff.length && <tr><td colSpan={4} style={{ ...td, textAlign: "center", color: C.muted }}>No time recorded on this project&apos;s tasks yet.</td></tr>}
              {p.staff.map((s) => (
                <tr key={s.userId}>
                  <td style={td}>{s.name}</td>
                  <td style={right} data-label="Hours">{s.hours.toLocaleString("en-IN")}</td>
                  <td style={right} data-label="Rate per hour">{s.rate ? inr(s.rate) : <span style={{ color: C.amber }}>Not set</span>}</td>
                  <td style={right} data-label="Cost">{inr(s.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 12, color: C.muted }}>Hours from the task timers, at each person&apos;s cost rate today. Only you (Admin) see this.</div>
      </section>
    </>
  );
}

export function ProjectCostsTab({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { firmSlug } = useParams<{ firmSlug: string }>();
  const q = useProjectCosts(projectId);
  const act = useConsultantPaymentAction(projectId);
  const [dialog, setDialog] = useState<ExpenseDialogState>(null);
  const [consultant, setConsultant] = useState(false);
  const c = q.data;
  if (q.isError && !c) return <div role="alert" style={errorBox}>{messageOf(q.error)}</div>;
  if (!c) return <div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div>;
  const remove = async (id: string) => {
    try { await act.remove.mutateAsync(id); toast("Consultant payment removed", "success"); } catch (err) { toast(messageOf(err), "error"); }
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
      {c.profit ? <Profit p={c.profit} /> : (
        <div style={figures}>
          <Figure label="Expenses approved" value={inr(c.expensesApproved)} note={c.expensesWaiting ? `${inr(c.expensesWaiting)} waiting for approval` : undefined} />
          <Figure label="Paid to consultants" value={inr(c.consultantTotal)} />
        </div>
      )}
      <section style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h2 style={h2}>Expenses <span style={{ color: C.muted, fontWeight: 400, fontSize: 13 }}>{inr(c.expensesApproved)} approved{c.expensesWaiting ? `, ${inr(c.expensesWaiting)} waiting` : ""}</span></h2>
          <button type="button" style={small} onClick={() => setDialog({ kind: "new" })}>Add expense</button>
        </div>
        <ExpenseTable rows={c.expenses} firmSlug={firmSlug} showPerson showProject={false} empty="No expenses on this project." onDialog={setDialog} />
      </section>
      <section style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h2 style={h2}>Paid to consultants <span style={{ color: C.muted, fontWeight: 400, fontSize: 13 }}>{inr(c.consultantTotal)}</span></h2>
          <button type="button" style={small} onClick={() => setConsultant(true)}>Record payment</button>
        </div>
        <div style={{ ...card, overflowX: "auto" }}>
          <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Paid to</th><th style={th}>Paid on</th><th style={{ ...th, textAlign: "right" }}>Amount</th><th style={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {!c.consultants.length && <tr><td colSpan={4} style={{ ...td, textAlign: "center", color: C.muted }}>No consultant payments recorded.</td></tr>}
              {c.consultants.map((p) => (
                <tr key={p.id}>
                  <td style={td}>{p.payee}{p.note && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{p.note}</div>}</td>
                  <td style={td} data-label="Paid on">{day(p.paidOn)}<div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>by {p.by}</div></td>
                  <td style={right} data-label="Amount">{inr(p.amount)}</td>
                  <td style={{ ...td, textAlign: "right" }} data-label="Actions"><button type="button" style={small} disabled={act.remove.isPending} onClick={() => remove(p.id)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <ExpenseDialogs dialog={dialog} list={{ today: c.today, canManage: true, projects: [{ id: projectId, name: projectName }] }} defaultProjectId={projectId} onClose={() => setDialog(null)} />
      {consultant && <ConsultantDialog projectId={projectId} costs={c} onClose={() => setConsultant(false)} />}
    </div>
  );
}
