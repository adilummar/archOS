"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { btn, C, input, label as labelStyle } from "@/components/events/EventDialogs";
import { isDuplicateClient } from "@/hooks/useCrm";
import { dueState, type DueState } from "@/lib/crm";

/** Pieces the leads and clients screens share. Colours and form styles come from the meetings dialogs. */
export const page: CSSProperties = { padding: "24px clamp(16px, 3vw, 40px)", maxWidth: 1400, margin: "0 auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 };
export const card: CSSProperties = { background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12 };
export const th: CSSProperties = { padding: "10px 14px", textAlign: "left", fontSize: 11, color: C.muted, fontWeight: 600, borderBottom: `1px solid ${C.line}`, whiteSpace: "nowrap" };
export const td: CSSProperties = { padding: "12px 14px", fontSize: 13, color: C.text, borderBottom: `1px solid ${C.line}`, verticalAlign: "top" };
export const errorBox: CSSProperties = { padding: "8px 10px", borderRadius: 8, background: "rgba(255,154,143,0.1)", color: C.red, fontSize: 12 };

/** "-₹40,345.17", not "₹-40,345.17" (PROJ-02). */
export const inr = (n: number) => `${n < 0 ? "-" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const day = (d: string, f = "d MMM yyyy") => format(parseISO(d), f);
export const messageOf = (e: unknown) => (e instanceof Error && e.message) || "Something went wrong. Please try again.";

export function Field({ label, htmlFor, wide, children }: { label: string; htmlFor: string; wide?: boolean; children: ReactNode }) {
  return <div style={wide ? { gridColumn: "1 / -1" } : undefined}><label style={labelStyle} htmlFor={htmlFor}>{label}</label>{children}</div>;
}
export const twoColumns: CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 };

/** A labelled text box bound to one key of a form's state. */
export function TextField<T extends Record<string, string>>({ form, set, name, label, wide, ...rest }: {
  form: T; set: (next: T) => void; name: keyof T & string; label: string; wide?: boolean; type?: string; min?: string; required?: boolean; maxLength?: number; placeholder?: string; inputMode?: "decimal" | "tel" | "email"; autoFocus?: boolean;
}) {
  const id = `crm-${name}`;
  return <Field label={label} htmlFor={id} wide={wide}><input id={id} autoComplete="off" style={input} value={form[name]} onChange={(e) => set({ ...form, [name]: e.target.value })} {...rest} /></Field>;
}

const DUE_COLOR: Record<Exclude<DueState, null>, string> = { overdue: C.red, today: C.amber, later: C.muted };
export function DueTag({ date, today }: { date: string | null; today: string }) {
  const s = dueState(date, today);
  if (!date || !s) return null;
  return <span style={{ color: DUE_COLOR[s], fontSize: 12, whiteSpace: "nowrap" }}>{s === "today" ? "Follow up today" : `${s === "overdue" ? "Overdue since" : "Follow up"} ${day(date, "d MMM")}`}</span>;
}

/** Saving a client that looks like an existing one is refused once; the second button saves it anyway. */
export function useClientSave(send: (allowDuplicate: boolean) => Promise<unknown>, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState(false);
  const run = async (allowDuplicate: boolean) => {
    if (busy) return;
    setBusy(true); setError(""); setDuplicate(false);
    try { await send(allowDuplicate); onDone(); }
    catch (e) { setError(messageOf(e)); setDuplicate(isDuplicateClient(e)); }
    finally { setBusy(false); }
  };
  const notice = error && (
    <div role="alert" style={{ ...errorBox, marginTop: 12 }}>
      {error}
      {duplicate && <div style={{ marginTop: 8 }}><button type="button" style={btn(false)} disabled={busy} onClick={() => run(true)}>No, save it as another client</button></div>}
    </div>
  );
  return { busy, run, notice };
}
