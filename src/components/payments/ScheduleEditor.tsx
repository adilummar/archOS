"use client";
/** The agreed fee and how it is divided. Saved in one go; the parts must add up to the fee. */
import { useState, type FormEvent } from "react";
import { ArrowUp, Plus, X } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { btn, C, input, label } from "@/components/events/EventDialogs";
import { card, errorBox, Field, inr, messageOf } from "@/components/crm/crm-ui";
import { MAX_MILESTONES, splitFee, sumAmounts } from "@/lib/payments";
import { useSavePayments, type ProjectPayments } from "@/hooks/usePayments";

interface Row { key: number; id: string | null; name: string; percent: number; percentText: string; amount: string; stageId: string; expectedDate: string; releasesStageId: string }
const num = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);
const short = (n: number) => String(Math.round(n * 100) / 100);
const iconButton = { minHeight: 38, width: 34, padding: 0, display: "grid", placeItems: "center", background: "transparent", border: 0, color: C.muted, cursor: "pointer" } as const;
let nextKey = 0;
const row = (r: Partial<Row> = {}): Row => ({ key: ++nextKey, id: null, name: "", percent: 0, percentText: "", amount: "", stageId: "", expectedDate: "", releasesStageId: "", ...r });

/** Amounts follow their percentages. */
function withFee(rows: Row[], fee: number): Row[] {
  const amounts = splitFee(fee, rows.map((r) => r.percent));
  return rows.map((r, i) => ({ ...r, amount: r.percent ? short(amounts[i]) : r.amount }));
}

function start(data: ProjectPayments): { fee: string; rows: Row[] } {
  const m = data.money!;
  // The lead's expected fee is only an offer: the person saving it agrees the fee. Accounts cannot, so they do not get it.
  const fee = m.fee || (data.canChangeFee ? m.leadFee : null) || 0;
  const rows = data.payments.length
    ? data.payments.map((p) => { const percent = fee ? (p.amount! / fee) * 100 : 0; return row({ id: p.id, name: p.name, percent, percentText: short(percent), amount: short(p.amount!), stageId: p.stageId ?? "", expectedDate: p.expectedDate ?? "", releasesStageId: p.releasesStageId ?? "" }); })
    : withFee(m.suggested.map((s) => row({ name: s.name, percent: s.percent, percentText: short(s.percent), stageId: s.stageId })), fee);
  return { fee: fee ? short(fee) : "", rows: rows.length ? rows : [row()] };
}

export function ScheduleEditor({ projectId, data, onClose }: { projectId: string; data: ProjectPayments; onClose: () => void }) {
  const money = data.money!;
  const [{ fee, rows }, setForm] = useState(() => start(data));
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const save = useSavePayments(projectId);
  const total = num(fee);
  const used = sumAmounts(rows.map((r) => num(r.amount)));
  const rest = Math.round((total - used) * 100) / 100;
  const feeChanged = !!money.fee && total !== money.fee;

  const set = (key: number, patch: Partial<Row>) => setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  const setPercent = (r: Row, percentText: string) => setForm((f) => ({ ...f, rows: withFee(f.rows.map((x) => (x.key === r.key ? { ...x, percentText, percent: num(percentText), amount: percentText ? x.amount : "" } : x)), num(f.fee)) }));
  const setAmount = (r: Row, amount: string) => { const percent = total ? (num(amount) / total) * 100 : 0; set(r.key, { amount, percent, percentText: percent ? short(percent) : "" }); };
  const moveUp = (i: number) => setForm((f) => ({ ...f, rows: f.rows.map((r, n) => (n === i - 1 ? f.rows[i] : n === i ? f.rows[i - 1] : r)) }));
  const setFee = (v: string) => setForm((f) => ({ fee: v, rows: num(v) > 0 ? withFee(f.rows, num(v)) : f.rows }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    setError("");
    try {
      await save.mutateAsync({ fee: fee || 0, reason, version: money.version, milestones: rows.map(({ id, name, amount, stageId, expectedDate, releasesStageId }) => ({ id, name, amount, stageId, expectedDate, releasesStageId: releasesStageId || null })) });
      toast("Payment schedule saved", "success");
      onClose();
    } catch (err) { setError(messageOf(err)); }
  };

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 16, paddingTop: 20 }}>
      <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "minmax(0, 220px) minmax(0, 1fr)", gap: 12 }}>
        <Field label="Agreed fee (₹), without GST" htmlFor="pay-fee">
          <input id="pay-fee" style={{ ...input, opacity: data.canChangeFee ? 1 : 0.6 }} inputMode="decimal" autoComplete="off" value={fee} disabled={!data.canChangeFee} onChange={(e) => setFee(e.target.value)} />
        </Field>
        {feeChanged && (
          <Field label="Why does the fee change?" htmlFor="pay-reason">
            <input id="pay-reason" style={input} required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Example: one more floor added" />
          </Field>
        )}
      </div>
      {!data.canChangeFee && !money.fee && <div style={{ fontSize: 13, color: C.amber }}>An Admin has to enter the agreed fee first.</div>}
      {data.canChangeFee && !money.fee && !!money.leadFee && <div style={{ fontSize: 12, color: C.muted }}>{inr(money.leadFee)} was the expected fee on the lead. Change it if you agreed something else.</div>}
      {!data.payments.length && money.suggestedFrom === "proposal" && <div style={{ fontSize: 12, color: C.muted }}>Filled in from the accepted proposal {money.proposal}. Link each payment to its stage, then save.</div>}

      <div style={{ display: "grid", gap: 10 }}>
        {rows.map((r, i) => (
          <fieldset key={r.key} className="pay-row" style={{ ...card, margin: 0, padding: 12, minWidth: 0 }}>
            <legend className="sr-only">Payment {i + 1}</legend>
            <div style={{ gridArea: "name" }}><label style={label} htmlFor={`pay-name-${r.key}`}>Payment</label>
              <input id={`pay-name-${r.key}`} style={input} required maxLength={120} autoComplete="off" placeholder="Example: Advance" value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></div>
            <div style={{ gridArea: "stage" }}><label style={label} htmlFor={`pay-stage-${r.key}`}>Bill when finished</label>
              <select id={`pay-stage-${r.key}`} style={input} value={r.stageId} onChange={(e) => set(r.key, { stageId: e.target.value })}>
                <option value="">No stage, bill on the date</option>
                {money.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                {r.stageId && !money.stages.some((s) => s.id === r.stageId) && <option value={r.stageId}>Archived stage</option>}
              </select></div>
            <div style={{ gridArea: "date" }}><label style={label} htmlFor={`pay-date-${r.key}`}>{r.stageId ? "Expected date" : "Bill on"}</label>
              <input id={`pay-date-${r.key}`} style={input} type="date" required={!r.stageId} value={r.expectedDate} onChange={(e) => set(r.key, { expectedDate: e.target.value })} /></div>
            <div style={{ gridArea: "percent" }}><label style={label} htmlFor={`pay-percent-${r.key}`}>%</label>
              <input id={`pay-percent-${r.key}`} style={input} inputMode="decimal" autoComplete="off" value={r.percentText} disabled={!total} onChange={(e) => setPercent(r, e.target.value)} /></div>
            <div style={{ gridArea: "amount" }}><label style={label} htmlFor={`pay-amount-${r.key}`}>Amount (₹)</label>
              <input id={`pay-amount-${r.key}`} style={input} inputMode="decimal" required autoComplete="off" value={r.amount} onChange={(e) => setAmount(r, e.target.value)} /></div>
            <div style={{ gridArea: "release" }}><label style={label} htmlFor={`pay-release-${r.key}`}>Hold back stage until paid</label>
              <select id={`pay-release-${r.key}`} style={input} value={r.releasesStageId} onChange={(e) => set(r.key, { releasesStageId: e.target.value })}>
                <option value="">Nothing: work goes on whether paid or not</option>
                {money.stages.filter((s) => s.id !== r.stageId).map((s) => <option key={s.id} value={s.id}>{s.name}: its tasks cannot start until this is paid</option>)}
                {r.releasesStageId && !money.stages.some((s) => s.id === r.releasesStageId) && <option value={r.releasesStageId}>Archived stage</option>}
              </select></div>
            <div style={{ gridArea: "remove", alignSelf: "end", display: "flex" }}>
              <button type="button" aria-label={`Move ${r.name || `payment ${i + 1}`} up`} title="Move up" disabled={i === 0} onClick={() => moveUp(i)} style={{ ...iconButton, opacity: i === 0 ? 0.3 : 1 }}><ArrowUp size={16} /></button>
              <button type="button" aria-label={`Remove ${r.name || `payment ${i + 1}`}`} title="Remove" onClick={() => setForm((f) => ({ ...f, rows: f.rows.filter((x) => x.key !== r.key) }))} style={iconButton}><X size={16} /></button>
            </div>
          </fieldset>
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between", alignItems: "center" }}>
        <button type="button" style={{ ...btn(false), display: "inline-flex", alignItems: "center", gap: 6 }} disabled={rows.length >= MAX_MILESTONES}
          onClick={() => setForm((f) => { const left = Math.max(0, rest); const percent = total ? (left / total) * 100 : 0; return { ...f, rows: [...f.rows, row({ amount: left ? short(left) : "", percent, percentText: percent ? short(percent) : "" })] }; })}><Plus size={14} /> Add payment</button>
        <div role="status" style={{ fontSize: 13, fontWeight: 600, color: rows.length && rest !== 0 ? C.amber : C.green }}>
          {!rows.length ? "No schedule" : !total ? "Enter the agreed fee" : rest === 0 ? "Adds up to the agreed fee" : rest > 0 ? `${inr(rest)} still to divide` : `${inr(-rest)} too much`}
        </div>
      </div>
      {error && <div role="alert" style={errorBox}>{error}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button type="button" style={btn(false)} onClick={onClose} disabled={save.isPending}>Cancel</button>
        <button type="submit" style={{ ...btn(true), opacity: save.isPending || (rows.length > 0 && rest !== 0) ? 0.6 : 1 }} disabled={save.isPending || (rows.length > 0 && (rest !== 0 || !total))}>Save</button>
      </div>
      <style>{`
        .pay-row { display: grid; gap: 10px; grid-template-columns: minmax(0, 2fr) minmax(0, 2fr) minmax(0, 150px) 76px minmax(0, 130px) 68px; grid-template-areas: "name stage date percent amount remove" "release release release release release release"; }
        @media (max-width: 1000px) { .pay-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 68px; grid-template-areas: "name name remove" "stage stage stage" "date date date" "percent amount amount" "release release release"; } }
      `}</style>
    </form>
  );
}
