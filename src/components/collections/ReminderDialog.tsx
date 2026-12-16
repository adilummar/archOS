"use client";
/**
 * Payment reminder (docs/FIRM_BUSINESS_PLAN.md step 3c): ready-written text for the chosen invoices, opened in the firm's own WhatsApp or mail
 * program. The app sends nothing itself; it keeps the day of the reminder on each invoice ("Reminded on 12 Dec").
 */
import { useMemo, useState } from "react";
import { toast } from "@/lib/store/toast.store";
import { rupees } from "@/lib/billing";
import { addMoney } from "@/lib/receipts";
import { mailtoLink, reminderText, whatsappLink, whatsappNumber, type Channel } from "@/lib/collections";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { day, errorBox, messageOf } from "@/components/crm/crm-ui";
import { useRecordReminder, type OwedClient } from "@/hooks/useCollections";

export function ReminderDialog({ client, firmName, paymentNote, today, onlyInvoiceId, onClose }: {
  client: OwedClient; firmName: string; paymentNote: string; today: string;
  /** Opened from one invoice: only that one is ticked at first. */
  onlyInvoiceId?: string;
  onClose: () => void;
}) {
  const record = useRecordReminder();
  const late = client.invoices.filter((i) => i.daysLate > 0).map((i) => i.id);
  const [picked, setPicked] = useState<string[]>(onlyInvoiceId ? [onlyInvoiceId] : late.length ? late : client.invoices.map((i) => i.id));
  const [phone, setPhone] = useState(client.phone);
  const [email, setEmail] = useState(client.email);
  const [edited, setEdited] = useState<string | null>(null);
  const [error, setError] = useState("");
  const chosen = client.invoices.filter((i) => picked.includes(i.id));
  const text = useMemo(() => reminderText({ clientName: client.name, firmName, paymentNote, today, invoices: chosen }), [client.name, firmName, paymentNote, today, chosen]);
  const body = edited ?? text.body;
  const wa = whatsappNumber(phone);
  const mailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const toggle = (id: string, on: boolean) => { setEdited(null); setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id))); };
  const keep = async (channel: Channel) => {
    setError("");
    try {
      await record.mutateAsync({ invoiceIds: picked, channel });
      toast(`Reminder noted on ${picked.length} invoice${picked.length === 1 ? "" : "s"}`, "success");
      onClose();
    } catch (err) { setError(messageOf(err)); }
  };
  const open = (channel: "whatsapp" | "email") => {
    if (!picked.length || record.isPending) return;
    const url = channel === "whatsapp" ? whatsappLink(wa!, body) : mailtoLink(email, text.subject, body);
    window.open(url, channel === "whatsapp" ? "_blank" : "_self", "noopener,noreferrer");
    void keep(channel);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(body); toast("Reminder copied", "success"); } catch { setError("Your browser did not allow copying. Select the text and copy it yourself."); }
  };

  return (
    <Modal title={`Payment reminder: ${client.name}`} onClose={onClose} busy={record.isPending} wide>
      <div style={{ display: "grid", gap: 12 }}>
        {client.advance > 0 && (
          <div style={{ ...errorBox, color: C.amber, background: "rgba(255,195,138,0.1)" }}>
            This client has {rupees(client.advance)} of advance not used yet. Use it on the invoice first (open the invoice, then “Use advance”).
          </div>
        )}
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 6 }}>
          <legend style={label}>Invoices in the reminder</legend>
          {client.invoices.map((i) => (
            <label key={i.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13, color: C.text, cursor: "pointer" }}>
              <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={picked.includes(i.id)} onChange={(e) => toggle(i.id, e.target.checked)} />
                {i.number} <span style={{ color: i.daysLate ? C.amber : C.muted }}>{i.daysLate ? `${i.daysLate} day${i.daysLate === 1 ? "" : "s"} late` : `due ${day(i.dueDate)}`}</span>
              </span>
              <span>{rupees(i.balance)}</span>
            </label>
          ))}
          <div style={{ fontSize: 12, color: C.muted, textAlign: "right" }}>Total {rupees(addMoney(...chosen.map((i) => i.balance)))}</div>
        </fieldset>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))", gap: 12 }}>
          <div>
            <label htmlFor="rem-phone" style={label}>WhatsApp number</label>
            <input id="rem-phone" style={input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" inputMode="tel" />
          </div>
          <div>
            <label htmlFor="rem-email" style={label}>Email</label>
            <input id="rem-email" style={input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@example.com" inputMode="email" />
          </div>
        </div>
        <div>
          <label htmlFor="rem-text" style={label}>Message</label>
          <textarea id="rem-text" style={{ ...input, minHeight: 200, fontFamily: "inherit", lineHeight: 1.5 }} value={body} onChange={(e) => setEdited(e.target.value)} />
          <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>You can change the words. The number or email above is used only for this reminder; it does not change the client’s details.</div>
        </div>
        {error && <div role="alert" style={errorBox}>{error}</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <button type="button" style={btn(false)} onClick={copy} disabled={!picked.length}>Copy text</button>
          <button type="button" style={btn(false)} onClick={() => keep("other")} disabled={!picked.length || record.isPending} title="Sent some other way (phone call, letter)">Mark as reminded</button>
          <button type="button" style={{ ...btn(false), opacity: mailOk && picked.length ? 1 : 0.5 }} onClick={() => open("email")} disabled={!mailOk || !picked.length || record.isPending} title={mailOk ? "" : "Enter an email address"}>Open in email</button>
          <button type="button" style={{ ...btn(true), opacity: wa && picked.length ? 1 : 0.5 }} onClick={() => open("whatsapp")} disabled={!wa || !picked.length || record.isPending} title={wa ? "" : "Enter a phone number with 10 digits, or with its country code"}>Open in WhatsApp</button>
        </div>
      </div>
    </Modal>
  );
}
