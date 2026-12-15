"use client";
/**
 * "Record payment" (docs/FIRM_BUSINESS_PLAN.md step 3b): money a client paid for a project, with the TDS they kept back. The money is put on the
 * project's open invoices, oldest first (or the invoice it was opened from first); what is left stays as the project's advance.
 */
import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { addMoney, METHODS, suggestAllocations } from "@/lib/receipts";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { day, errorBox, Field, messageOf, twoColumns } from "@/components/crm/crm-ui";
import { useCreateReceipt, useReceiptPrepare } from "@/hooks/useReceipts";

const num = (s: string) => (s.trim() && Number.isFinite(Number(s)) ? Math.round(Number(s) * 100) / 100 : 0);

export function RecordPaymentDialog({ firmSlug, projectId: fixedProject, projects, invoiceId, onClose }: {
  firmSlug: string;
  /** Opened from an invoice or a project: the project is fixed. */
  projectId?: string;
  /** Opened from Finance: the projects to choose from. */
  projects?: Array<{ id: string; name: string }>;
  /** Opened from an invoice: its money goes there first. */
  invoiceId?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(fixedProject ?? "");
  const q = useReceiptPrepare(projectId);
  const create = useCreateReceipt();
  const d = q.data;
  // Empty date or payer = the defaults of the chosen project (today, its client).
  const [form, setF] = useState({ receivedOn: "", amount: "", tds: "", method: "bank", reference: "", payerName: null as string | null, note: "" });
  const f = { ...form, receivedOn: form.receivedOn || d?.today || "", payerName: form.payerName ?? d?.project.payerName ?? "" };
  const [given, setGiven] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");

  // The invoice it was opened from comes first.
  const open = useMemo(() => (d ? [...d.open].sort((a, b) => (a.id === invoiceId ? -1 : b.id === invoiceId ? 1 : 0)) : []), [d, invoiceId]);
  const money = addMoney(num(f.amount), num(f.tds));
  // Until the person changes an invoice's amount, the money is spread over the open invoices by itself.
  const shares = touched ? given : Object.fromEntries(suggestAllocations(money, open).map((a) => [a.invoiceId, String(a.amount)]));
  const used = addMoney(...open.map((i) => num(shares[i.id] ?? "")));
  const left = addMoney(money, -used);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (left < 0) { setError("The invoices add up to more than was received with the TDS."); return; }
    try {
      const r = await create.mutateAsync({
        projectId, receivedOn: f.receivedOn, amount: num(f.amount), tds: num(f.tds), method: f.method, reference: f.reference.trim(),
        payerName: f.payerName.trim(), note: f.note.trim(),
        allocations: open.map((i) => ({ invoiceId: i.id, amount: num(shares[i.id] ?? "") })).filter((a) => a.amount > 0),
      });
      toast(`Payment ${r.number} recorded`, "success");
      onClose();
      router.push(`/${firmSlug}/finance/receipts/${r.id}`);
    } catch (err) { setError(messageOf(err)); }
  };

  return (
    <Modal title="Record payment" onClose={onClose} busy={create.isPending} wide>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        {!fixedProject && (
          <Field label="Project" htmlFor="r-project">
            <select id="r-project" style={input} required value={projectId} onChange={(e) => { setProjectId(e.target.value); setGiven({}); setTouched(false); setF((x) => ({ ...x, payerName: null })); }}>
              <option value="">Choose the project…</option>
              {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        {projectId && !d && !q.isError && <div aria-busy="true" style={{ fontSize: 13, color: C.muted }}>Loading…</div>}
        {q.isError && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
        {d && (
          <>
            <div style={twoColumns} className="m-stack">
              <Field label="Date received" htmlFor="r-date"><input id="r-date" type="date" style={input} required max={d.today} value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></Field>
              <Field label="Received from" htmlFor="r-payer"><input id="r-payer" style={input} maxLength={160} value={f.payerName} onChange={(e) => setF({ ...f, payerName: e.target.value })} placeholder={d.project.name} /></Field>
              <Field label="Amount received (₹)" htmlFor="r-amount"><input id="r-amount" style={{ ...input, textAlign: "right" }} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="0" autoFocus /></Field>
              <Field label="TDS deducted by the client (₹)" htmlFor="r-tds"><input id="r-tds" style={{ ...input, textAlign: "right" }} inputMode="decimal" value={f.tds} onChange={(e) => setF({ ...f, tds: e.target.value })} placeholder="0" /></Field>
              <Field label="How it came" htmlFor="r-method">
                <select id="r-method" style={input} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                  {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Reference (UTR, cheque number)" htmlFor="r-ref"><input id="r-ref" style={input} maxLength={80} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
            </div>
            <div>
              <div style={label}>Put it on these invoices</div>
              {!open.length && <div style={{ fontSize: 13, color: C.muted }}>This project has no open invoice. The whole payment is kept as an advance and can be used on the next invoice.</div>}
              <div style={{ display: "grid", gap: 6 }}>
                {open.map((i) => (
                  <div key={i.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 140px", gap: 8, alignItems: "center" }}>
                    <div style={{ fontSize: 13, color: C.text }}>{i.number} <span style={{ color: C.muted }}>· {day(i.invoiceDate)} · still due {rupees(i.balance)}</span></div>
                    <input
                      aria-label={`Amount for ${i.number}`} style={{ ...input, textAlign: "right" }} inputMode="decimal" value={shares[i.id] ?? ""} placeholder="0"
                      onChange={(e) => { setGiven({ ...shares, [i.id]: e.target.value }); setTouched(true); }}
                    />
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 8, fontSize: 13, color: left < 0 ? C.red : C.muted }}>
                {money > 0 && (left < 0 ? `That is ${rupees(-left)} more than was received.` : left > 0 ? `${rupees(left)} is kept as an advance for this project.` : "All of it settles these invoices.")}
                {d.advance > 0 && <div>This project already holds {rupees(d.advance)} as an advance. Use it from the invoice with “Use advance”.</div>}
              </div>
            </div>
            <Field label="Note (optional)" htmlFor="r-note"><input id="r-note" style={input} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <p style={{ margin: 0, fontSize: 12, color: C.muted }}>The receipt gets the next number of your series (RC/…) and cannot be changed afterwards, only cancelled.</p>
          </>
        )}
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn(false)} onClick={onClose}>Back</button>
          <button type="submit" style={btn(true)} disabled={!d || create.isPending || money <= 0 || left < 0}>{create.isPending ? "Saving…" : "Record payment"}</button>
        </div>
      </form>
    </Modal>
  );
}
