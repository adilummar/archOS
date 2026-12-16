"use client";
/**
 * The money side of an issued invoice (docs/FIRM_BUSINESS_PLAN.md step 3b): what was received and credited, what is still due, and the actions
 * Record payment, Use advance and Credit note. Not printed: the invoice the client gets stays as it was issued.
 */
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { addMoney, creditNoteTax } from "@/lib/receipts";
import { btn, C, input, Modal } from "@/components/events/EventDialogs";
import { card, day, errorBox, Field, messageOf } from "@/components/crm/crm-ui";
import { Figure, figures } from "@/components/payments/payments-ui";
import { useInvoiceMoney } from "@/hooks/useReceipts";
import type { InvoiceView } from "@/hooks/useInvoices";
import { RecordPaymentDialog } from "./RecordPaymentDialog";
import { CHANNELS } from "@/lib/collections";
import { useOutstanding } from "@/hooks/useCollections";
import { ReminderDialog } from "@/components/collections/ReminderDialog";

const STATE: Record<string, [string, string]> = { unpaid: ["Unpaid", C.amber], part: ["Part paid", C.blue], paid: ["Paid", C.green] };
const num = (s: string) => (s.trim() && Number.isFinite(Number(s)) ? Math.round(Number(s) * 100) / 100 : 0);

function CreditNoteDialog({ i, firmSlug, onClose }: { i: InvoiceView; firmSlug: string; onClose: () => void }) {
  const act = useInvoiceMoney(i.id);
  const router = useRouter();
  const credited = addMoney(...i.money.creditNotes.map((c) => c.taxable));
  const room = addMoney(i.totals.taxable, -credited);
  const [f, setF] = useState({ noteDate: i.today, taxable: "", reason: "" });
  const [error, setError] = useState("");
  let preview: ReturnType<typeof creditNoteTax> | null = null;
  try {
    // The tax shown is a preview; the server works it out again. Earlier notes' tax is not known here, so the last paise may differ.
    preview = num(f.taxable) > 0 && num(f.taxable) <= room ? creditNoteTax(num(f.taxable), i.totals, { taxable: 0, cgst: 0, sgst: 0, igst: 0 }) : null;
  } catch { preview = null; }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const c = await act.creditNote.mutateAsync({ noteDate: f.noteDate, taxable: num(f.taxable), reason: f.reason.trim() });
      toast(`Credit note ${c.number} made`, "success");
      onClose();
      router.push(`/${firmSlug}/finance/credit-notes/${c.id}`);
    } catch (err) { setError(messageOf(err)); }
  };
  return (
    <Modal title={`Credit note for invoice ${i.number}`} onClose={onClose} busy={act.creditNote.isPending}>
      <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.text }}>
          Takes an amount off this invoice, with the same GST. It gets the next number of your credit note series (CN/…) and cannot be changed or deleted.
          {i.pay && i.pay.received > 0 && " If the invoice was already paid, the money it no longer needs is kept as an advance for this project."}
        </p>
        <Field label="Date" htmlFor="cn-date"><input id="cn-date" type="date" style={input} required min={i.invoiceDate} max={i.today} value={f.noteDate} onChange={(e) => setF({ ...f, noteDate: e.target.value })} /></Field>
        <Field label={`Amount to take off, before tax (up to ${rupees(room)})`} htmlFor="cn-amount"><input id="cn-amount" style={{ ...input, textAlign: "right" }} inputMode="decimal" required value={f.taxable} onChange={(e) => setF({ ...f, taxable: e.target.value })} autoFocus /></Field>
        <Field label="Reason" htmlFor="cn-reason"><input id="cn-reason" style={input} required maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="For example: fee reduced as agreed" /></Field>
        {preview && <div style={{ fontSize: 13, color: C.muted }}>With GST: about {rupees(preview.total)}</div>}
        {num(f.taxable) > room && <div style={{ fontSize: 13, color: C.red }}>That is more than is left on this invoice.</div>}
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn(false)} onClick={onClose}>Back</button>
          <button type="submit" style={btn(true)} disabled={act.creditNote.isPending || num(f.taxable) <= 0 || num(f.taxable) > room}>Make credit note</button>
        </div>
      </form>
    </Modal>
  );
}

export function InvoiceMoney({ i, firmSlug }: { i: InvoiceView; firmSlug: string }) {
  const act = useInvoiceMoney(i.id);
  const [dialog, setDialog] = useState<"pay" | "credit" | "remind" | null>(null);
  const pay = i.pay;
  const owed = useOutstanding();
  const client = owed.data?.clients.find((c) => c.invoices.some((x) => x.id === i.id));
  if (i.status !== "issued" || !pay) return null;
  const [state, color] = STATE[pay.state];
  const credited = addMoney(...i.money.creditNotes.map((c) => c.taxable));
  const advance = async () => {
    try { const r = await act.useAdvance.mutateAsync(); toast(`${rupees(r.used)} of the advance used on this invoice`, "success"); } catch (err) { toast(messageOf(err), "error"); }
  };
  return (
    <section className="print:hidden" style={{ display: "grid", gap: 12 }} aria-label="Payments on this invoice">
      <div style={figures}>
        <Figure label="Status" value={state} color={color} note={pay.balance > 0 ? `Due by ${day(i.dueDate)}` : undefined} />
        <Figure label="Received" value={rupees(pay.received)} note="TDS included" />
        {pay.credited > 0 && <Figure label="Credit notes" value={rupees(pay.credited)} />}
        <Figure label="Still due" value={rupees(pay.balance)} color={pay.balance > 0 ? C.amber : C.text} />
      </div>
      {(i.money.receipts.length > 0 || i.money.creditNotes.length > 0) && (
        <div style={{ ...card, padding: 14, display: "grid", gap: 6, fontSize: 13 }}>
          {i.money.receipts.map((r) => (
            <div key={r.id} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span><Link href={`/${firmSlug}/finance/receipts/${r.id}`} style={{ color: C.blue }}>Receipt {r.number}</Link> <span style={{ color: C.muted }}>· {day(r.receivedOn)}</span></span>
              <span style={{ color: C.text }}>{rupees(r.amount)}</span>
            </div>
          ))}
          {i.money.creditNotes.map((c) => (
            <div key={c.id} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span><Link href={`/${firmSlug}/finance/credit-notes/${c.id}`} style={{ color: C.blue }}>Credit note {c.number}</Link> <span style={{ color: C.muted }}>· {day(c.noteDate)} · {c.reason}</span></span>
              <span style={{ color: C.text }}>{rupees(c.total)}</span>
            </div>
          ))}
        </div>
      )}
      {i.money.reminders.length > 0 && (
        <div style={{ fontSize: 13, color: C.muted }}>
          Reminders: {i.money.reminders.map((r) => `${day(r.sentOn, "d MMM")} by ${CHANNELS[r.channel]} (${r.by})`).join(", ")}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {pay.balance > 0 && <button type="button" style={btn(true)} onClick={() => setDialog("pay")}>Record payment</button>}
        {pay.balance > 0 && i.money.advance > 0 && (
          <button type="button" style={btn(false)} disabled={act.useAdvance.isPending} onClick={advance}>Use advance ({rupees(Math.min(i.money.advance, pay.balance))})</button>
        )}
        {credited < i.totals.taxable && <button type="button" style={btn(false)} onClick={() => setDialog("credit")}>Credit note</button>}
        {pay.balance > 0 && client && <button type="button" style={btn(false)} onClick={() => setDialog("remind")}>Send reminder</button>}
        {!i.money.canCancel && <span style={{ alignSelf: "center", fontSize: 12, color: C.muted }}>This invoice has a payment or a credit note, so it is corrected with a credit note, not cancelled.</span>}
      </div>
      {dialog === "pay" && <RecordPaymentDialog firmSlug={firmSlug} projectId={i.projectId} invoiceId={i.id} onClose={() => setDialog(null)} />}
      {dialog === "credit" && <CreditNoteDialog i={i} firmSlug={firmSlug} onClose={() => setDialog(null)} />}
      {dialog === "remind" && client && owed.data && <ReminderDialog client={client} firmName={owed.data.firmName} paymentNote={owed.data.paymentNote} today={owed.data.today} onlyInvoiceId={i.id} onClose={() => setDialog(null)} />}
    </section>
  );
}
