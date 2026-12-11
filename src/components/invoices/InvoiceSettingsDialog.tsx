"use client";
/** Number prefix, tax and payment details of the firm's invoices. Admin changes them; Accounts can read them. */
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { toast } from "@/lib/store/toast.store";
import { btn, C, input, label, Modal } from "@/components/events/EventDialogs";
import { errorBox, Field, messageOf, twoColumns } from "@/components/crm/crm-ui";
import { stateName } from "@/lib/invoices";
import { invoiceNumber, financialYear } from "@/lib/billing";
import { useInvoiceSettings, useSaveInvoiceSettings, type InvoiceSettingsView } from "@/hooks/useInvoices";

function Form({ data, firmSlug, onClose }: { data: InvoiceSettingsView; firmSlug: string; onClose: () => void }) {
  const s = data.settings;
  const [f, setF] = useState({ prefix: s.prefix, sacCode: s.sacCode, gstRate: String(s.gstRate), dueDays: String(s.dueDays), paymentNote: s.paymentNote, terms: s.terms });
  const [error, setError] = useState("");
  const save = useSaveInvoiceSettings();
  const ro = !data.canEdit;
  const seller = data.seller;
  const example = invoiceNumber((f.prefix || "XXX").toUpperCase(), financialYear(new Date().toISOString().slice(0, 10)), 1);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending || ro) return;
    setError("");
    try {
      await save.mutateAsync({ ...f, gstRate: Number(f.gstRate), dueDays: Number(f.dueDays) });
      toast("Invoice settings saved", "success");
      onClose();
    } catch (err) { setError(messageOf(err)); }
  };
  const text = (name: keyof typeof f, title: string, extra: Record<string, unknown> = {}) => (
    <Field label={title} htmlFor={`inv-${name}`}><input id={`inv-${name}`} style={input} value={f[name]} disabled={ro} onChange={(e) => setF({ ...f, [name]: e.target.value })} {...extra} /></Field>
  );

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
      <div style={{ fontSize: 13, color: C.text, background: "#0F0F0F", border: `1px solid ${C.line}`, borderRadius: 8, padding: 12 }}>
        <div style={label}>Invoices are issued by</div>
        {seller.legalName ? (
          <>
            <div style={{ fontWeight: 600 }}>{seller.legalName}</div>
            <div style={{ color: C.muted, fontSize: 12 }}>{[stateName(seller.stateCode), seller.gstin ? `GSTIN ${seller.gstin}` : "No GSTIN: invoices without GST"].filter(Boolean).join(" · ")}</div>
          </>
        ) : <div style={{ color: C.amber }}>Your Company Details are not filled in yet.</div>}
        {data.canEdit && <Link href={`/${firmSlug}/settings?section=company-details`} style={{ color: C.blue, fontSize: 12 }}>Change Company Details</Link>}
      </div>
      <div style={twoColumns}>
        {text("prefix", "Number prefix", { maxLength: 5, required: true, placeholder: "CDA" })}
        <div style={{ alignSelf: "end", fontSize: 12, color: C.muted, paddingBottom: 10 }}>First number: {example}</div>
        {text("sacCode", "SAC code", { maxLength: 8, inputMode: "numeric", placeholder: seller.gstin ? "Ask your accountant" : "Not needed without GSTIN" })}
        {text("gstRate", "GST rate (%)", { inputMode: "decimal" })}
        {text("dueDays", "Payment due after (days)", { inputMode: "numeric" })}
      </div>
      <Field label="How to pay (bank account, UPI)" htmlFor="inv-paymentNote"><textarea id="inv-paymentNote" rows={3} maxLength={600} style={{ ...input, resize: "vertical" }} value={f.paymentNote} disabled={ro} onChange={(e) => setF({ ...f, paymentNote: e.target.value })} /></Field>
      <Field label="Terms printed at the bottom" htmlFor="inv-terms"><textarea id="inv-terms" rows={2} maxLength={600} style={{ ...input, resize: "vertical" }} value={f.terms} disabled={ro} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
      <p style={{ margin: 0, fontSize: 12, color: C.muted }}>Numbers start again at 0001 every 1 April. Ask your accountant to check the SAC code and GST rate before your first real invoice.</p>
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" style={btn(false)} onClick={onClose}>{ro ? "Close" : "Cancel"}</button>
        {!ro && <button type="submit" style={btn(true)} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>}
      </div>
    </form>
  );
}

export function InvoiceSettingsDialog({ firmSlug, onClose }: { firmSlug: string; onClose: () => void }) {
  const q = useInvoiceSettings();
  return (
    <Modal title="Invoice settings" onClose={onClose} busy={false} wide>
      {q.isError && <div role="alert" style={errorBox}>{messageOf(q.error)}</div>}
      {!q.data && !q.isError && <div aria-busy="true" style={{ color: C.muted, fontSize: 13 }}>Loading…</div>}
      {q.data && <Form data={q.data} firmSlug={firmSlug} onClose={onClose} />}
    </Modal>
  );
}
