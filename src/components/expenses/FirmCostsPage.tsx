"use client";
/**
 * The firm's month (docs/FIRM_BUSINESS_PLAN.md step 5): fixed costs (rent, software, ...) entered per month, and what came in and went out.
 * Not split over projects (owner, 2026-12-16). Admin and Accounts (finance/layout.tsx and the API).
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "@/lib/store/toast.store";
import { FIXED_COST_CATEGORIES, type FixedCostCategory } from "@/lib/expenses";
import { btn, C, Footer, input, Modal, useSubmit } from "@/components/events/EventDialogs";
import { card, errorBox, Field, inr, messageOf, page, td, th, twoColumns } from "@/components/crm/crm-ui";
import { Figure, figures } from "@/components/payments/payments-ui";
import { useFirmCostAction, useFirmMonth } from "@/hooks/useExpenses";
import { SkeletonCard } from "@/components/shared/Skeleton";

const small = { ...btn(false), minHeight: 30, padding: "0 10px", fontSize: 12 } as const;
const shift = (month: string, by: number) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + by, 1)); return d.toISOString().slice(0, 7); };
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

function AddDialog({ month, onClose }: { month: string; onClose: () => void }) {
  const act = useFirmCostAction();
  const [f, setF] = useState({ month, category: "" as FixedCostCategory | "", amount: "", note: "" });
  const { busy, error, run } = useSubmit(() => act.add.mutateAsync(f), () => { toast("Cost added", "success"); onClose(); });
  return (
    <Modal title="Add a fixed cost" onClose={onClose} busy={busy}>
      <form onSubmit={run} style={{ display: "grid", gap: 12 }}>
        <div style={twoColumns} className="m-stack">
          <Field label="Month" htmlFor="f-month"><input id="f-month" type="month" style={input} required value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></Field>
          <Field label="Kind" htmlFor="f-kind">
            <select id="f-kind" style={input} required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as FixedCostCategory })}>
              <option value="">Choose…</option>
              {Object.entries(FIXED_COST_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Amount (₹)" htmlFor="f-amount"><input id="f-amount" style={input} inputMode="decimal" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Note (optional)" htmlFor="f-note"><input id="f-note" style={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Add" />
      </form>
    </Modal>
  );
}

export function FirmCostsPage({ firmSlug }: { firmSlug: string }) {
  const [month, setMonth] = useState("");
  const q = useFirmMonth(month);
  const act = useFirmCostAction();
  const [adding, setAdding] = useState(false);
  const d = q.data;
  const shown = month || d?.month || "";
  const remove = async (id: string) => {
    try { await act.remove.mutateAsync(id); toast("Cost removed", "success"); } catch (err) { toast(messageOf(err), "error"); }
  };
  return (
    <div style={page}>
      <header className="m-wrap" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <Link href={`/${firmSlug}/finance`} style={{ fontSize: 12, color: C.muted, textDecoration: "none" }}>Finance</Link>
          <h2 style={{ margin: "2px 0 0", fontSize: 24, fontWeight: 600, color: C.text }}>Costs by month</h2>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: C.muted }}>Rent, software and other fixed costs, and what came in and went out each month.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Link href={`/${firmSlug}/expenses`} style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Expenses</Link>
          <button type="button" style={btn(true)} disabled={!d} onClick={() => setAdding(true)}>Add fixed cost</button>
        </div>
      </header>
      {shown && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" style={small} aria-label="Month before" onClick={() => setMonth(shift(shown, -1))}>‹</button>
          <input type="month" aria-label="Month" style={{ ...input, width: "auto" }} value={shown} max={d?.today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button type="button" style={small} aria-label="Month after" disabled={!!d && shown >= d.today.slice(0, 7)} onClick={() => setMonth(shift(shown, 1))}>›</button>
          <span style={{ fontSize: 13, color: C.muted }}>{monthName(shown)}</span>
        </div>
      )}
      {q.isError && !d && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
      {!d && !q.isError && <div role="status" aria-busy="true" aria-label="Loading costs"><SkeletonCard count={3} height={72} /></div>}
      {d && (
        <>
          <div style={figures}>
            <Figure label="Billed" value={inr(d.billed)} note={`Without GST. Received ${inr(d.received)}`} />
            <Figure label="Expenses approved" value={inr(d.expenses)} note="By the day they were spent" />
            <Figure label="Paid to consultants" value={inr(d.consultants)} />
            <Figure label="Fixed costs" value={inr(d.fixed)} />
            <Figure label="Billed less these costs" value={inr(d.net)} note="Staff time is not included" color={d.net < 0 ? C.red : C.green} />
          </div>
          <section style={{ display: "grid", gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: C.text }}>Fixed costs of {monthName(d.month)}</h2>
            <div style={{ ...card, overflowX: "auto" }}>
              <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={th}>Kind</th><th style={{ ...th, textAlign: "right" }}>Amount</th><th style={th}>Entered by</th><th style={th}><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {!d.costs.length && <tr><td colSpan={4} style={{ ...td, textAlign: "center", color: C.muted }}>No fixed costs for this month yet.</td></tr>}
                  {d.costs.map((c) => (
                    <tr key={c.id}>
                      <td style={td}>{FIXED_COST_CATEGORIES[c.category]}{c.note && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{c.note}</div>}</td>
                      <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }} data-label="Amount">{inr(c.amount)}</td>
                      <td style={td} data-label="Entered by">{c.by}</td>
                      <td style={{ ...td, textAlign: "right" }} data-label="Actions"><button type="button" style={small} disabled={act.remove.isPending} onClick={() => remove(c.id)}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {adding && d && <AddDialog month={d.month} onClose={() => setAdding(false)} />}
    </div>
  );
}
