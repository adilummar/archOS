"use client";
/** "Who owes what" on Finance (step 3c): unpaid invoices per client by how late they are, with a reminder and a statement for each client. */
import { Fragment, useState } from "react";
import Link from "next/link";
import { rupees } from "@/lib/billing";
import { BUCKETS, BUCKET_KEYS, CHANNELS } from "@/lib/collections";
import { btn, C } from "@/components/events/EventDialogs";
import { day, messageOf, td, th } from "@/components/crm/crm-ui";
import type { Outstanding, OwedClient, Reminded } from "@/hooks/useCollections";
import { ReminderDialog } from "./ReminderDialog";

const right = { ...td, textAlign: "right", whiteSpace: "nowrap" } as const;
const small = { ...btn(false), minHeight: 30, padding: "0 10px", fontSize: 12 } as const;
const SHORT = { current: "Not due", d30: "1-30", d60: "31-60", d90: "61-90", over90: "90+" } as const;

export const remindedText = (r: Reminded | null) => (r ? `Reminded ${day(r.sentOn, "d MMM")}${r.count > 1 ? ` (${r.count} times)` : ""} by ${CHANNELS[r.channel]}` : "Not reminded");

export function OutstandingList({ firmSlug, data, error }: { firmSlug: string; data: Outstanding | undefined; error: unknown }) {
  const [open, setOpen] = useState<string | null>(null);
  const [reminding, setReminding] = useState<OwedClient | null>(null);
  const cols = 9;
  return (
    <>
      <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={th}>Client</th>
            {BUCKET_KEYS.map((k) => <th key={k} style={{ ...th, textAlign: "right" }} title={BUCKETS[k]}>{SHORT[k]}</th>)}
            <th style={{ ...th, textAlign: "right" }}>Total due</th>
            <th style={{ ...th, textAlign: "right" }} title="Money received and not used on an invoice yet">Advance</th>
            <th style={th} />
          </tr>
        </thead>
        <tbody>
          {!!error && !data && <tr><td colSpan={cols} style={{ ...td, color: C.red }}>{messageOf(error)}</td></tr>}
          {!data && !error && <tr><td colSpan={cols} style={{ ...td, color: C.muted }}>Loading…</td></tr>}
          {data && !data.clients.length && <tr><td colSpan={cols} style={{ ...td, textAlign: "center", color: C.muted }}>Nobody owes you money on an issued invoice.</td></tr>}
          {data?.clients.map((c) => (
            <Fragment key={c.key}>
              <tr>
                <td style={td}>
                  <button type="button" onClick={() => setOpen(open === c.key ? null : c.key)} aria-expanded={open === c.key}
                    style={{ background: "transparent", border: 0, padding: 0, color: C.text, fontWeight: 600, cursor: "pointer", textAlign: "left", fontSize: 13 }}>
                    {open === c.key ? "▾" : "▸"} {c.name}
                  </button>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>
                    {c.invoices.length} invoice{c.invoices.length === 1 ? "" : "s"} · {c.projects.length === 1 ? c.projects[0].name : `${c.projects.length} projects`} · <span style={{ color: c.reminded ? C.muted : c.overdue ? C.amber : C.muted }}>{remindedText(c.reminded)}</span>
                  </div>
                </td>
                {BUCKET_KEYS.map((k) => (
                  <td key={k} style={{ ...right, color: !c.buckets[k] ? C.muted : k === "current" ? C.text : k === "d30" ? C.amber : C.red }} data-label={BUCKETS[k]}>{c.buckets[k] ? rupees(c.buckets[k]) : "–"}</td>
                ))}
                <td style={{ ...right, fontWeight: 600 }} data-label="Total due">{rupees(c.total)}</td>
                <td style={{ ...right, color: c.advance ? C.blue : C.muted }} data-label="Advance">{c.advance ? rupees(c.advance) : "–"}</td>
                <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>
                  <span style={{ display: "inline-flex", gap: 6 }}>
                    <button type="button" style={small} onClick={() => setReminding(c)}>Remind</button>
                    <Link href={`/${firmSlug}/finance/statement?client=${encodeURIComponent(c.key)}`} style={{ ...small, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Statement</Link>
                  </span>
                </td>
              </tr>
              {open === c.key && c.invoices.map((i) => (
                <tr key={i.id} style={{ background: "rgba(255,255,255,0.02)" }}>
                  <td style={{ ...td, paddingLeft: 30 }}>
                    <Link href={`/${firmSlug}/finance/invoices/${i.id}`} style={{ color: C.blue, fontWeight: 600 }}>{i.number}</Link>
                    <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{i.projectName} · dated {day(i.invoiceDate)} · due {day(i.dueDate)} · {remindedText(i.reminded)}</div>
                  </td>
                  {BUCKET_KEYS.map((k) => <td key={k} style={{ ...right, color: C.muted }} data-label={BUCKETS[k]}>{i.bucket === k ? rupees(i.balance) : ""}</td>)}
                  <td style={right} data-label="Due">{rupees(i.balance)}<div style={{ fontSize: 12, color: C.muted }}>of {rupees(i.total)}</div></td>
                  <td style={td} />
                  <td style={{ ...td, textAlign: "right", color: i.daysLate ? C.amber : C.muted, fontSize: 12, whiteSpace: "nowrap" }}>{i.daysLate ? `${i.daysLate} day${i.daysLate === 1 ? "" : "s"} late` : "Not due yet"}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          {data && data.clients.length > 1 && (
            <tr>
              <td style={{ ...td, fontWeight: 600 }}>All clients</td>
              {BUCKET_KEYS.map((k) => <td key={k} style={{ ...right, fontWeight: 600 }} data-label={BUCKETS[k]}>{data.buckets[k] ? rupees(data.buckets[k]) : "–"}</td>)}
              <td style={{ ...right, fontWeight: 600 }} data-label="Total due">{rupees(data.total)}</td>
              <td style={td} /><td style={td} />
            </tr>
          )}
        </tbody>
      </table>
      {reminding && data && <ReminderDialog client={reminding} firmName={data.firmName} paymentNote={data.paymentNote} today={data.today} onClose={() => setReminding(null)} />}
    </>
  );
}
