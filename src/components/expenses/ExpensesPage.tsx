"use client";
/**
 * Expenses (docs/FIRM_BUSINESS_PLAN.md step 5, owner decisions 2026-12-16). Everybody enters their own and sees only their own; Admin and
 * Accounts also approve or reject the others' and mark them paid back. An expense to charge to the client goes on an invoice of its project.
 */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { EXPENSE_CATEGORIES, sumMoney, type ExpenseCategory } from "@/lib/expenses";
import { btn, C, Footer, input, label, Modal, useSubmit } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, inr, messageOf, page, td, th, twoColumns } from "@/components/crm/crm-ui";
import { EmptyState } from "@/components/shared/EmptyState";
import { SkeletonCard } from "@/components/shared/Skeleton";
import { Figure, figures } from "@/components/payments/payments-ui";
import { useExpenseAction, useExpenses, type ExpenseList, type ExpenseRow } from "@/hooks/useExpenses";

const small = { ...btn(false), minHeight: 30, padding: "0 10px", fontSize: 12 } as const;
const tabStyle = (on: boolean) => ({ ...btn(on), minHeight: 34, fontSize: 13 }) as const;

/** What happened to an expense, in words, with its colour. */
export function ExpenseStatus({ e }: { e: ExpenseRow }) {
  const [text, color] = e.status === "submitted" ? ["Waiting for approval", C.amber]
    : e.status === "rejected" ? ["Rejected", C.red]
    : !e.reimburse ? ["Approved, paid by the firm", C.green]
    : e.paidBack ? [`Paid back ${day(e.paidBack.on)}`, C.green]
    : ["Approved, to pay back", C.blue];
  return (
    <div style={{ display: "grid", gap: 2 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color, whiteSpace: "nowrap" }}>{text}</span>
      {e.status === "rejected" && e.rejectReason && <span style={{ fontSize: 12, color: C.muted }}>{e.rejectReason}</span>}
      {e.chargeToClient && <span style={{ fontSize: 12, color: C.muted }}>{e.invoice ? (e.invoice.status === "issued" ? `Charged on ${e.invoice.number}` : "In a draft invoice") : "To charge to the client"}</span>}
    </div>
  );
}

export function ExpenseDialog({ list, existing, defaultProjectId, onClose }: { list: Pick<ExpenseList, "today" | "canManage" | "projects">; existing?: ExpenseRow; defaultProjectId?: string; onClose: () => void }) {
  const act = useExpenseAction();
  const [f, setF] = useState(() => ({
    spentOn: existing?.spentOn ?? list.today, projectId: existing ? existing.projectId ?? "" : defaultProjectId ?? "", category: existing?.category ?? ("" as ExpenseCategory | ""),
    amount: existing ? String(existing.amount) : "", note: existing?.note ?? "", chargeToClient: existing?.chargeToClient ?? false, reimburse: existing?.reimburse ?? true,
  }));
  const data = { ...f, chargeToClient: !!f.projectId && f.chargeToClient };
  const { busy, error, run } = useSubmit(
    () => (existing ? act.update.mutateAsync({ id: existing.id, ...data }) : act.create.mutateAsync(data)),
    () => { toast(existing ? (existing.status === "rejected" ? "Expense sent again" : "Expense saved") : list.canManage && f.reimburse === false ? "Expense recorded" : "Expense added", "success"); onClose(); },
  );
  return (
    <Modal title={existing ? "Change expense" : "Add expense"} onClose={onClose} busy={busy}>
      <form onSubmit={run} style={{ display: "grid", gap: 12 }}>
        {existing?.status === "rejected" && <div style={{ fontSize: 12, color: C.amber }}>Rejected: {existing.rejectReason}. Saving sends it for approval again.</div>}
        <div style={twoColumns} className="m-stack">
          <Field label="Spent on" htmlFor="x-day"><input id="x-day" type="date" style={input} required max={list.today} value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></Field>
          <Field label="Amount (₹)" htmlFor="x-amount"><input id="x-amount" style={input} inputMode="decimal" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="For" htmlFor="x-project">
            <select id="x-project" style={input} value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}>
              <option value="">Office (no project)</option>
              {list.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="What for" htmlFor="x-type">
            <select id="x-type" style={input} required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as ExpenseCategory })}>
              <option value="">Choose…</option>
              {Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Note (optional)" htmlFor="x-note" wide><input id="x-note" style={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="For example: cab to the site and back" /></Field>
        </div>
        {f.projectId && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, color: C.text }}>
            <input type="checkbox" checked={f.chargeToClient} onChange={(e) => setF({ ...f, chargeToClient: e.target.checked })} style={{ marginTop: 2 }} />
            <span>Charge it to the client<span style={{ display: "block", fontSize: 12, color: C.muted }}>Once approved, it can be added to the project&apos;s next invoice.</span></span>
          </label>
        )}
        {list.canManage && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, color: C.text }}>
            <input type="checkbox" checked={!f.reimburse} onChange={(e) => setF({ ...f, reimburse: !e.target.checked })} style={{ marginTop: 2 }} />
            <span>Paid from the firm&apos;s account<span style={{ display: "block", fontSize: 12, color: C.muted }}>Nothing to pay back to anybody.</span></span>
          </label>
        )}
        <Footer busy={busy} error={error} onClose={onClose} submitLabel={existing ? "Save" : "Add"} />
      </form>
    </Modal>
  );
}

function RejectDialog({ e, onClose }: { e: ExpenseRow; onClose: () => void }) {
  const act = useExpenseAction();
  const [reason, setReason] = useState("");
  const { busy, error, run } = useSubmit(() => act.review.mutateAsync({ id: e.id, approve: false, reason }), () => { toast("Expense rejected", "success"); onClose(); });
  return (
    <Modal title={`Reject ${e.userName}'s expense`} onClose={onClose} busy={busy}>
      <form onSubmit={run}>
        <p style={{ margin: "0 0 12px", fontSize: 13, color: C.text }}>{inr(e.amount)} on {day(e.spentOn)}. {e.userName} sees the reason and can change it and send it again.</p>
        <Field label="Reason" htmlFor="x-reason"><input id="x-reason" style={input} required maxLength={300} value={reason} onChange={(ev) => setReason(ev.target.value)} /></Field>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Reject" danger />
      </form>
    </Modal>
  );
}

function PayBackDialog({ e, today, onClose }: { e: ExpenseRow; today: string; onClose: () => void }) {
  const act = useExpenseAction();
  const [f, setF] = useState({ paidBackOn: today, note: "" });
  const { busy, error, run } = useSubmit(() => act.payBack.mutateAsync({ id: e.id, ...f }), () => { toast(`Marked paid back to ${e.userName}`, "success"); onClose(); });
  return (
    <Modal title={`Pay back ${e.userName}`} onClose={onClose} busy={busy}>
      <form onSubmit={run} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text }}>{inr(e.amount)}, spent on {day(e.spentOn)}. This cannot be undone.</p>
        <Field label="Paid back on" htmlFor="x-paid"><input id="x-paid" type="date" style={input} required max={today} value={f.paidBackOn} onChange={(ev) => setF({ ...f, paidBackOn: ev.target.value })} /></Field>
        <Field label="Note (optional)" htmlFor="x-pnote"><input id="x-pnote" style={input} maxLength={300} value={f.note} onChange={(ev) => setF({ ...f, note: ev.target.value })} placeholder="For example: UPI, with the salary" /></Field>
        <Footer busy={busy} error={error} onClose={onClose} submitLabel="Mark paid back" />
      </form>
    </Modal>
  );
}

type Dialog = { kind: "edit" | "reject" | "payback" | "delete"; e: ExpenseRow } | { kind: "new" } | null;

/** The table of expenses, with the actions the caller may take on each. */
export function ExpenseTable({ rows, firmSlug, showPerson, showProject = true, empty, onDialog }: { rows: ExpenseRow[]; firmSlug: string; showPerson: boolean; showProject?: boolean; empty: string; onDialog: (d: Dialog) => void }) {
  const act = useExpenseAction();
  const approve = async (e: ExpenseRow) => {
    try { await act.review.mutateAsync({ id: e.id, approve: true }); toast(`${e.userName}'s expense approved`, "success"); } catch (err) { toast(messageOf(err), "error"); }
  };
  const cols = 4 + (showPerson ? 1 : 0) + (showProject ? 1 : 0);
  return (
    <div style={{ ...card, overflowX: "auto" }}>
      <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>
          <th style={th}>Spent on</th>{showPerson && <th style={th}>Person</th>}{showProject && <th style={th}>For</th>}
          <th style={{ ...th, textAlign: "right" }}>Amount</th><th style={th}>Status</th><th style={th}><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>
          {!rows.length && <tr><td colSpan={cols} style={{ ...td, textAlign: "center", color: C.muted }}>{empty}</td></tr>}
          {rows.map((e) => (
            <tr key={e.id}>
              <td style={td}>
                {day(e.spentOn)}
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{EXPENSE_CATEGORIES[e.category]}{e.note ? `: ${e.note}` : ""}</div>
              </td>
              {showPerson && <td style={td} data-label="Person">{e.userName}</td>}
              {showProject && <td style={td} data-label="For">{e.projectId ? <Link href={`/${firmSlug}/projects/${e.projectId}`} style={{ color: C.blue, textDecoration: "none" }}>{e.projectName}</Link> : <span style={{ color: C.muted }}>Office</span>}</td>}
              <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }} data-label="Amount">{inr(e.amount)}</td>
              <td style={td} data-label="Status"><ExpenseStatus e={e} /></td>
              <td style={{ ...td, textAlign: "right" }} data-label="Actions">
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  {e.canReview && <><button type="button" style={small} disabled={act.review.isPending} onClick={() => approve(e)}>Approve</button><button type="button" style={small} onClick={() => onDialog({ kind: "reject", e })}>Reject</button></>}
                  {e.canPayBack && <button type="button" style={small} onClick={() => onDialog({ kind: "payback", e })}>Mark paid back</button>}
                  {e.canEdit && <><button type="button" style={small} onClick={() => onDialog({ kind: "edit", e })}>{e.status === "rejected" ? "Change and resend" : "Change"}</button><button type="button" style={small} onClick={() => onDialog({ kind: "delete", e })}>Delete</button></>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeleteDialog({ e, onClose }: { e: ExpenseRow; onClose: () => void }) {
  const act = useExpenseAction();
  const { busy, error, run } = useSubmit(() => act.remove.mutateAsync(e.id), () => { toast("Expense deleted", "success"); onClose(); });
  return (
    <Modal title="Delete this expense?" onClose={onClose} busy={busy}>
      <form onSubmit={run}><p style={{ margin: 0, fontSize: 13, color: C.text }}>{inr(e.amount)} on {day(e.spentOn)}.</p><Footer busy={busy} error={error} onClose={onClose} submitLabel="Delete" danger /></form>
    </Modal>
  );
}

/** The dialogs the table opens; shared with the project's Costs tab. */
export function ExpenseDialogs({ dialog, list, defaultProjectId, onClose }: { dialog: Dialog; list: Pick<ExpenseList, "today" | "canManage" | "projects">; defaultProjectId?: string; onClose: () => void }) {
  if (!dialog) return null;
  if (dialog.kind === "new") return <ExpenseDialog list={list} defaultProjectId={defaultProjectId} onClose={onClose} />;
  if (dialog.kind === "edit") return <ExpenseDialog list={list} existing={dialog.e} onClose={onClose} />;
  if (dialog.kind === "reject") return <RejectDialog e={dialog.e} onClose={onClose} />;
  if (dialog.kind === "payback") return <PayBackDialog e={dialog.e} today={list.today} onClose={onClose} />;
  return <DeleteDialog e={dialog.e} onClose={onClose} />;
}
export type { Dialog as ExpenseDialogState };

type Tab = "mine" | "approve" | "payback" | "all";

export function ExpensesPage({ firmSlug }: { firmSlug: string }) {
  const q = useExpenses();
  const d = q.data;
  const [tab, setTab] = useState<Tab | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [person, setPerson] = useState("");
  const current: Tab = tab ?? (d?.toApprove?.length ? "approve" : "mine");
  const people = d?.all ? [...new Map(d.all.map((e) => [e.userId, e.userName])).entries()].sort((a, b) => a[1].localeCompare(b[1])) : [];
  const rows = !d ? [] : current === "approve" ? d.toApprove ?? [] : current === "payback" ? d.toPayBack ?? [] : current === "all" ? (d.all ?? []).filter((e) => !person || e.userId === person) : d.mine;
  const waitingMine = d ? sumMoney(d.mine.filter((e) => e.status === "submitted").map((e) => e.amount)) : 0;
  const owedMine = d ? sumMoney(d.mine.filter((e) => e.status === "approved" && e.reimburse && !e.paidBack).map((e) => e.amount)) : 0;
  const tabs: Array<[Tab, ReactNode]> = d?.canManage
    ? [["approve", `To approve (${d.toApprove?.length ?? 0})`], ["payback", `To pay back (${d.toPayBack?.length ?? 0})`], ["all", "All"], ["mine", "Mine"]]
    : [];
  return (
    <div style={page}>
      <header className="m-wrap" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 600, color: C.text }}>Expenses</h2>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: C.muted, minHeight: 18 }}>{!d ? "" : d.canManage ? "Money the team spent for the firm: approve it, then pay it back." : "Money you spent for the firm. An Admin or Accounts approves it and pays you back."}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {d?.canManage && <Link href={`/${firmSlug}/finance/costs`} style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Fixed costs by month</Link>}
          <button type="button" style={btn(true)} disabled={!d} onClick={() => setDialog({ kind: "new" })}>Add expense</button>
        </div>
      </header>
      {q.isError && !d && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
      {!d && !q.isError && <div role="status" aria-busy="true" aria-label="Loading expenses"><SkeletonCard count={3} height={72} /></div>}
      {d && (
        <>
          <div style={figures}>
            <Figure label="Yours waiting for approval" value={inr(waitingMine)} />
            <Figure label="To be paid back to you" value={inr(owedMine)} color={owedMine ? C.blue : C.text} />
            {d.canManage && <Figure label="To approve" value={inr(sumMoney((d.toApprove ?? []).map((e) => e.amount)))} note={`${d.toApprove?.length ?? 0} expense${d.toApprove?.length === 1 ? "" : "s"}`} color={d.toApprove?.length ? C.amber : C.text} />}
            {d.canManage && <Figure label="To pay back" value={inr(sumMoney((d.toPayBack ?? []).map((e) => e.amount)))} note={`${d.toPayBack?.length ?? 0} expense${d.toPayBack?.length === 1 ? "" : "s"}`} />}
          </div>
          {tabs.length > 0 && (
            <div role="tablist" aria-label="Which expenses" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              {tabs.map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={current === id} style={tabStyle(current === id)} onClick={() => setTab(id)}>{text}</button>)}
              {current === "all" && people.length > 1 && (
                <select aria-label="Person" style={{ ...input, width: "auto", minWidth: 160 }} value={person} onChange={(e) => setPerson(e.target.value)}>
                  <option value="">Everybody</option>
                  {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
            </div>
          )}
          {current === "mine" && !d.mine.length
            ? <div style={card}><EmptyState icon={Wallet} title="No expenses yet" description="Spent money for the firm, for a project or the office? Add it here and it gets paid back once approved." /></div>
            : <ExpenseTable rows={rows} firmSlug={firmSlug} showPerson={current !== "mine"} onDialog={setDialog}
                empty={current === "approve" ? "Nothing waiting for approval." : current === "payback" ? "Nobody is waiting to be paid back." : "No expenses."} />}
          <div style={{ ...label, textTransform: "none", letterSpacing: 0, fontSize: 12 }}>No bill photo is kept: keep the paper bill until it is paid back.</div>
        </>
      )}
      {d && <ExpenseDialogs dialog={dialog} list={d} onClose={() => setDialog(null)} />}
    </div>
  );
}
