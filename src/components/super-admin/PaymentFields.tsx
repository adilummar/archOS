"use client";
import { PAYMENT_METHODS } from "@/lib/billing";
import { Field, inputClass } from "./platform-ui";

export interface PaymentForm { paidOn: string; method: string; reference: string; amountReceived: string }
export const blankPayment = (today: string): PaymentForm => ({ paidOn: today, method: "bank", reference: "", amountReceived: "" });

/** How an invoice was paid. The amount stays empty when the full total arrived. */
export function PaymentFields({ value, today, total, onChange }: { value: PaymentForm; today: string; total: number; onChange: (v: PaymentForm) => void }) {
  return (
    <>
      <Field label="Paid on"><input type="date" required max={today} value={value.paidOn} onChange={(e) => onChange({ ...value, paidOn: e.target.value })} className={inputClass} /></Field>
      <Field label="Paid by">
        <select value={value.method} onChange={(e) => onChange({ ...value, method: e.target.value })} className={inputClass}>
          {Object.entries(PAYMENT_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </Field>
      <Field label="Reference, such as the UTR number (optional)"><input maxLength={120} value={value.reference} onChange={(e) => onChange({ ...value, reference: e.target.value })} className={inputClass} /></Field>
      <Field label="Amount received in ₹, only if different (for example after TDS)">
        <input type="number" min={0} step="0.01" placeholder={total.toFixed(2)} value={value.amountReceived} onChange={(e) => onChange({ ...value, amountReceived: e.target.value })} className={inputClass} />
      </Field>
    </>
  );
}
