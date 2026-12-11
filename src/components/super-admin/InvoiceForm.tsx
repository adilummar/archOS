"use client";
import { useEffect, useState } from "react";
import { GST_STATES, rupees, taxOn, type Buyer } from "@/lib/billing";
import { dayText, isDay, periodEnd } from "@/lib/subscription";
import { blankPayment, PaymentFields, type PaymentForm } from "./PaymentFields";
import { ErrorBox, Field, inputClass, plainButton, platformRequest, primaryButton } from "./platform-ui";

interface PlanOption { key: string; name: string; monthlyPrice: number | null; isActive: boolean }
export interface SellerBrief { ready: boolean; gstin: string; stateCode: string; gstRate: number }
interface Props {
  firmId: string;
  planType: string;
  buyer: Buyer;
  seller: SellerBrief;
  nextStart: string;
  today: string;
  onDone: (paid: boolean) => void;
  onCancel: () => void;
}

const priceOf = (plans: PlanOption[], key: string, months: string) => {
  const price = plans.find((p) => p.key === key)?.monthlyPrice;
  return price == null ? "" : String(Math.round(price * Number(months) * 100) / 100);
};

/** A new invoice for one firm, unpaid or together with its payment. */
export function InvoiceForm({ firmId, planType, buyer, seller, nextStart, today, onDone, onCancel }: Props) {
  const [plans, setPlans] = useState<PlanOption[] | null>(null);
  const [planKey, setPlanKey] = useState("");
  const [months, setMonths] = useState("1");
  const [startsOn, setStartsOn] = useState(nextStart);
  const [taxable, setTaxable] = useState("");
  const [to, setTo] = useState<Buyer>(buyer);
  const [paid, setPaid] = useState(false);
  const [payment, setPayment] = useState<PaymentForm>(() => blankPayment(today));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    platformRequest<PlanOption[]>("/api/v1/platform/plans").then((all) => {
      const list = all.filter((p) => p.key !== "trial" && (p.isActive || p.key === planType));
      const key = list.some((p) => p.key === planType) ? planType : list[0]?.key ?? "";
      setPlans(list);
      setPlanKey(key);
      setTaxable(priceOf(list, key, "1"));
    }).catch((e) => setError(e.message));
  }, [planType]);

  const choose = (key: string, m: string) => {
    setPlanKey(key);
    setMonths(m);
    setTaxable(priceOf(plans ?? [], key, m));
  };
  const setGstin = (value: string) => {
    const gstin = value.toUpperCase();
    setTo({ ...to, gstin, stateCode: GST_STATES[gstin.slice(0, 2)] ? gstin.slice(0, 2) : to.stateCode });
  };
  const tax = taxOn(Number(taxable) || 0, seller, to.stateCode);
  const end = isDay(startsOn) ? periodEnd(startsOn, Number(months)) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await platformRequest(`/api/v1/platform/firms/${firmId}/invoices`, "POST", { planKey, months, startsOn, taxable, buyer: to, ...(paid ? { payment } : {}) });
      onDone(paid);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="border border-border rounded-lg p-4 my-4 bg-canvas">
      <h3 className="font-medium mb-3">New invoice</h3>
      <div className="grid grid-cols-2 gap-4 m-stack">
        <Field label="Plan">
          <select required value={planKey} onChange={(e) => choose(e.target.value, months)} className={inputClass}>
            {plans?.map((p) => <option key={p.key} value={p.key}>{p.name}{p.monthlyPrice === null ? "" : ` (${rupees(p.monthlyPrice)} a month)`}</option>)}
          </select>
        </Field>
        <Field label="Period">
          <select value={months} onChange={(e) => choose(planKey, e.target.value)} className={inputClass}>
            {[1, 2, 3, 6, 12, 24].map((m) => <option key={m} value={m}>{m === 1 ? "1 month" : `${m} months`}</option>)}
          </select>
        </Field>
        <Field label="Starts on"><input type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={inputClass} /></Field>
        <Field label="Amount in ₹ before GST"><input type="number" required min={0} step="0.01" value={taxable} onChange={(e) => setTaxable(e.target.value)} className={inputClass} /></Field>
        <Field label="Customer's name"><input required maxLength={160} value={to.name} onChange={(e) => setTo({ ...to, name: e.target.value })} className={inputClass} /></Field>
        <Field label="Customer's GSTIN (optional)"><input maxLength={20} value={to.gstin} onChange={(e) => setGstin(e.target.value)} className={inputClass} /></Field>
        <Field label="Customer's address"><textarea required rows={2} maxLength={500} value={to.address} onChange={(e) => setTo({ ...to, address: e.target.value })} className={inputClass} /></Field>
        <Field label="Customer's state">
          <select required value={to.stateCode} onChange={(e) => setTo({ ...to, stateCode: e.target.value })} className={inputClass}>
            <option value="">Choose a state</option>
            {Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
      </div>
      <p className="mt-4" data-testid="invoice-total">
        {end && <>{dayText(startsOn)} to {dayText(end)}. </>}
        {!seller.gstin ? "No GST, because your business details have no GSTIN. " : tax.igst ? `IGST ${rupees(tax.igst)}. ` : `CGST ${rupees(tax.cgst)}, SGST ${rupees(tax.sgst)}. `}
        <strong>Total {rupees(tax.total)}</strong>
      </p>
      <label className="flex items-center gap-2 my-4"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />The payment has already arrived</label>
      {paid && <div className="grid grid-cols-2 gap-4 m-stack mb-4"><PaymentFields value={payment} today={today} total={tax.total} onChange={setPayment} /></div>}
      <p className="text-xs text-muted mb-4">Please check it: an invoice cannot be edited afterwards, only cancelled.</p>
      <ErrorBox text={error} />
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className={plainButton}>Back</button>
        <button type="submit" disabled={busy || !plans} className={primaryButton}>{busy ? "Saving..." : paid ? "Create and record payment" : "Create invoice"}</button>
      </div>
    </form>
  );
}
