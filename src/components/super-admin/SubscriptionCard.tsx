"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { rupees, type Buyer } from "@/lib/billing";
import type { CompanyDetails } from "@/lib/company-details";
import { dayText, STATE_LABELS, statusText, type SubscriptionStatus } from "@/lib/subscription";
import { mailtoLink, type Reminder } from "@/lib/reminders";
import type { Invoice } from "@/services/billing.service";
import { InvoiceForm, type SellerBrief } from "./InvoiceForm";
import { blankPayment, PaymentFields, type PaymentForm } from "./PaymentFields";
import { ErrorBox, Field, inputClass, invoiceStatus, plainButton, platformRequest, primaryButton, stateBadge, type InvoiceStatusKey } from "./platform-ui";

interface Billing { today: string; status: SubscriptionStatus; nextStart: string; invoices: Invoice[]; buyer: Buyer; company: CompanyDetails | null; reminder: Reminder | null; seller: SellerBrief }
interface FirmInfo { id: string; planType: string; status: string; archivedAt: string | null }
type Open = { what: "invoice" } | { what: "dates" } | { what: "pay" | "cancel"; invoice: Invoice } | null;

const link = "text-accent hover:underline font-medium";

/** The firm's subscription: where it stands, its invoices and payments, and changing the dates by hand. */
export function SubscriptionCard({ firm, onChanged }: { firm: FirmInfo; onChanged: () => void }) {
  const url = `/api/v1/platform/firms/${firm.id}/billing`;
  const [data, setData] = useState<Billing | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(() => platformRequest<Billing>(url).then(setData).catch((e) => setError(e.message)), [url]);
  // firm.status: suspending or activating by hand changes the line shown here.
  useEffect(() => { void load(); }, [load, firm.status]);

  const show = (next: Open) => { setNote(""); setOpen(next); };
  const done = (message: string) => { setOpen(null); setNote(message); onChanged(); void load(); };

  if (!data) {
    return (
      <section className="bg-surface border border-border p-6 rounded-lg mb-6">
        <h2 className="text-lg font-bold mb-4">Subscription</h2>
        {error ? <ErrorBox text={error} /> : <p className="text-muted">Loading...</p>}
      </section>
    );
  }
  const { status, invoices, today, seller, buyer, company, reminder } = data;

  return (
    <section className="bg-surface border border-border p-6 rounded-lg mb-6">
      <div className="flex items-center justify-between gap-3 mb-3 m-wrap">
        <h2 className="text-lg font-bold">Subscription</h2>
        <div className="flex gap-2">
          <button type="button" onClick={() => show({ what: "dates" })} className={plainButton}>Change dates</button>
          <button type="button" onClick={() => show({ what: "invoice" })} disabled={!seller.ready} className={primaryButton}>New invoice</button>
        </div>
      </div>
      <p className="mb-2" data-testid="subscription-status"><span className={`${stateBadge(status.state)} mr-2`}>{STATE_LABELS[status.state]}</span>{statusText(status)}</p>
      {!seller.ready && <p className="text-muted">Enter your business details on the <Link href="/super-admin/billing" className={link}>Billing page</Link> before the first invoice.</p>}
      {status.byHand && !firm.archivedAt && <p className="text-muted">A payment does not open this firm again. Use Activate at the top.</p>}
      <p className="text-muted mb-2" data-testid="company-details">
        {company
          ? <>Invoices to <span className="text-primary">{company.legalName}</span>{company.gstin ? `, GSTIN ${company.gstin}` : ", no GSTIN"}{company.pan && `, PAN ${company.pan}`}{company.billingEmail && `, ${company.billingEmail}`}</>
          : "This firm has not entered its company details yet (its Admin does that in Settings, Company Details). Check the customer's details on the invoice."}
      </p>
      {note && <p role="status" className="text-muted">{note}</p>}

      {reminder && !open && <ReminderBox reminder={reminder} />}

      {open?.what === "invoice" && (
        <InvoiceForm firmId={firm.id} planType={firm.planType} buyer={buyer} seller={seller} nextStart={data.nextStart} today={today} onCancel={() => setOpen(null)}
          onDone={(paid) => done(paid ? "Invoice created and payment recorded." : "Invoice created. Record the payment here when it arrives.")} />
      )}
      {open?.what === "dates" && <DatesForm url={url} status={status} onCancel={() => setOpen(null)} onDone={() => done("Saved. It applies to the firm at once.")} />}
      {open?.what === "pay" && <PayForm key={open.invoice.id} invoice={open.invoice} today={today} onCancel={() => setOpen(null)} onDone={() => done("Payment recorded.")} />}
      {open?.what === "cancel" && <CancelForm key={open.invoice.id} invoice={open.invoice} onCancel={() => setOpen(null)} onDone={done} />}

      {invoices.length > 0 && (
        <div className="overflow-x-auto mt-4">
          <table className="m-cards w-full text-left">
            <thead className="border-b border-border text-muted">
              <tr>{["Invoice", "Period", "Total", "Status", "Actions"].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoices.map((i) => {
                const s = invoiceStatus[i.status as InvoiceStatusKey];
                return (
                  <tr key={i.id}>
                    <td className="py-2 pr-4"><Link href={`/super-admin/billing/${i.id}`} className={`${link} whitespace-nowrap`}>{i.number}</Link></td>
                    <td data-label="Period" className="py-2 pr-4 text-muted">{i.planName}, {dayText(i.startsOn)} to {dayText(i.endsOn)}</td>
                    <td data-label="Total" className="py-2 pr-4 whitespace-nowrap">{rupees(i.total)}</td>
                    <td data-label="Status" className={`py-2 pr-4 ${s.tone}`}>{s.label}{i.status === "paid" && i.paidOn ? ` ${dayText(i.paidOn)}` : ""}</td>
                    <td data-label="Actions" className="py-2">
                      <div className="flex gap-3">
                        {i.status === "unpaid" && <button type="button" onClick={() => show({ what: "pay", invoice: i })} className={link}>Record payment</button>}
                        {i.status !== "cancelled" && <button type="button" onClick={() => show({ what: "cancel", invoice: i })} className="text-danger hover:underline font-medium">Cancel</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A ready-written message. The Super Admin sends it themselves, by email or WhatsApp. */
function ReminderBox({ reminder }: { reminder: Reminder }) {
  const [copied, setCopied] = useState<"" | "yes" | "failed">("");
  const copy = () => navigator.clipboard.writeText(reminder.body).then(() => setCopied("yes"), () => setCopied("failed"));
  return (
    <details className="border border-border rounded-lg p-4 my-4 bg-canvas" data-testid="reminder">
      <summary className="cursor-pointer font-medium">Payment reminder, ready to send</summary>
      <p className="text-muted mt-3">To {reminder.to}. Subject: {reminder.subject}</p>
      <p className="whitespace-pre-line my-3">{reminder.body}</p>
      <div className="flex items-center gap-2 m-wrap">
        <a href={mailtoLink(reminder)} className={primaryButton}>Open in email</a>
        <button type="button" onClick={copy} className={plainButton}>Copy for WhatsApp</button>
        {copied && <span role="status" className="text-muted">{copied === "yes" ? "Copied." : "Could not copy. Select the text above instead."}</span>}
      </div>
    </details>
  );
}

interface InnerProps { title: string; action: string; onSubmit: () => Promise<void>; onCancel: () => void; children: React.ReactNode }

/** A small form inside the card: it shows its own error and stays open until the server accepts. */
function Inner({ title, action, onSubmit, onCancel, children }: InnerProps) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSubmit();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="border border-border rounded-lg p-4 my-4 bg-canvas">
      <h3 className="font-medium mb-3">{title}</h3>
      <ErrorBox text={error} />
      <div className="grid grid-cols-2 gap-4 m-stack">{children}</div>
      <div className="flex gap-2 justify-end mt-4">
        <button type="button" onClick={onCancel} className={plainButton}>Back</button>
        <button type="submit" disabled={busy} className={primaryButton}>{busy ? "Saving..." : action}</button>
      </div>
    </form>
  );
}

function DatesForm({ url, status, onDone, onCancel }: { url: string; status: SubscriptionStatus; onDone: () => void; onCancel: () => void }) {
  const [form, setForm] = useState({ kind: status.kind as string, endsOn: status.endsOn ?? "", cancelled: status.cancelled, reason: "" });
  return (
    <Inner title="Change the subscription by hand" action="Save" onCancel={onCancel} onSubmit={async () => { await platformRequest(url, "PATCH", form); onDone(); }}>
      <Field label="Type">
        <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={inputClass}>
          <option value="trial">Free trial</option>
          <option value="paid">Paid</option>
          <option value="open">No end date (never asked to pay)</option>
        </select>
      </Field>
      {form.kind !== "open" && (
        <Field label="Last day"><input type="date" required value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} className={inputClass} /></Field>
      )}
      {form.kind === "paid" && (
        <label className="flex items-center gap-2 col-span-2">
          <input type="checkbox" checked={form.cancelled} onChange={(e) => setForm({ ...form, cancelled: e.target.checked })} />
          The customer is leaving: read-only straight after the last day, without the 7 extra days
        </label>
      )}
      <Field label="Reason (kept in Activity)" wide><input required maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputClass} /></Field>
    </Inner>
  );
}

function PayForm({ invoice, today, onDone, onCancel }: { invoice: Invoice; today: string; onDone: () => void; onCancel: () => void }) {
  const [form, setForm] = useState<PaymentForm>(() => blankPayment(today));
  const submit = async () => {
    await platformRequest(`/api/v1/platform/billing/invoices/${invoice.id}/pay`, "POST", form);
    onDone();
  };
  return (
    <Inner title={`Record payment for ${invoice.number} (${rupees(invoice.total)})`} action="Record payment" onCancel={onCancel} onSubmit={submit}>
      <PaymentFields value={form} today={today} total={invoice.total} onChange={setForm} />
    </Inner>
  );
}

function CancelForm({ invoice, onDone, onCancel }: { invoice: Invoice; onDone: (message: string) => void; onCancel: () => void }) {
  const [reason, setReason] = useState("");
  const paid = invoice.status === "paid";
  const submit = async () => {
    const { datesRestored } = await platformRequest<{ datesRestored: boolean }>(`/api/v1/platform/billing/invoices/${invoice.id}/cancel`, "POST", { reason });
    if (!paid) onDone("Invoice cancelled.");
    else if (datesRestored) onDone("Invoice cancelled. The subscription is as it was before the payment.");
    else onDone("Invoice cancelled. The dates were changed by hand since the payment, so they were left alone.");
  };
  return (
    <Inner title={`Cancel ${invoice.number}`} action="Cancel invoice" onCancel={onCancel} onSubmit={submit}>
      <p className="text-muted col-span-2">The number stays in the list as cancelled and is not used again.{paid ? " The subscription goes back to what it was before this payment." : ""}</p>
      <Field label="Reason" wide><input required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
    </Inner>
  );
}
