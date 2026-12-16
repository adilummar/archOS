"use client";
/**
 * Alert Centre → Settings (docs/ALERT_CENTRE_PLAN.md step 3). Everyone sees the firm's rules; only an Admin edits them
 * (the server enforces it too). Edits are kept as a draft and only changed rules are sent. Also: per-project inactivity
 * limits (Admin) and the delivery options, of which only in-app exists so far (the rest greyed out).
 */
import React, { useMemo, useState } from "react";
import { RotateCcw, Search } from "lucide-react";
import { C } from "@/components/events/EventDialogs";
import { toast } from "@/lib/store/toast.store";
import { ALERT_RULE_DEFAULTS, ALERT_SEVERITIES, ALERT_RECIPIENTS, type AlertRuleKey } from "@/lib/alerts";
import { useAlertRules, useSaveAlertRules, useSetProjectInactiveDays, type AlertRuleView, type AlertRulePatch, type ProjectInactivityLimit } from "@/hooks/useAlerts";

/** "1 days after the visit" reads "1 day after the visit" (ALERT-04). */
function dayWord(n: number, label: string): string {
  return n === 1 ? label.replace(/^days\b/, "day") : label;
}

const FEATURE_NAME: Record<string, string> = { CRM: "CRM", FINANCE: "Finance", MEETINGS: "Meetings", SITE_REPORTS: "Site reports", ATTENDANCE: "Attendance" };

const SEV_COLOR: Record<string, string> = { critical: C.red, warning: C.amber, update: C.blue, done: C.green };
const SEV_LABEL: Record<string, string> = { critical: "Critical", warning: "Warning", update: "Update", done: "Done" };
const RECIPIENT_LABEL: Record<string, string> = { assignee: "Assignee", team_lead: "Team lead", admin: "Admin", creator: "Organiser" };
/** For the meeting reminder, "assignee" means everyone invited to the meeting. */
const recipientLabel = (ruleKey: string, p: string) => (ruleKey === "meeting_reminder" && p === "assignee" ? "Invited" : RECIPIENT_LABEL[p] ?? p);

const card: React.CSSProperties = { background: C.bg, borderWidth: 1, borderStyle: "solid", borderColor: C.line, borderRadius: 12, padding: 16 };
const label: React.CSSProperties = { fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: C.muted, fontWeight: 700 };
const cell: React.CSSProperties = { padding: "9px 10px", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line, verticalAlign: "top" };
const num: React.CSSProperties = { width: 62, minHeight: 30, padding: "4px 8px", borderRadius: 6, background: "#0F0F0F", color: C.text, borderWidth: 1, borderStyle: "solid", borderColor: C.line, fontSize: 13 };
const btn = (primary = false): React.CSSProperties => ({ minHeight: 32, padding: "0 14px", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer", borderWidth: 1, borderStyle: "solid",
  borderColor: primary ? C.green : C.line, background: primary ? C.green : "transparent", color: primary ? "#0B0B0B" : C.text, display: "inline-flex", alignItems: "center", gap: 6 });
const chip = (on: boolean): React.CSSProperties => ({ padding: "2px 8px", borderRadius: 99, fontSize: 11, cursor: "pointer", borderWidth: 1, borderStyle: "solid",
  borderColor: on ? `${C.green}88` : C.line, background: on ? "rgba(111,220,149,0.12)" : "transparent", color: on ? C.text : C.muted, fontWeight: on ? 600 : 500 });

/** Phone and tablet layout (up to 900 px, the table needs 720 px of content): each rule becomes a stacked card (the 5-column table needed sideways scrolling); touch-sized controls. */
const RULES_CSS = `@media (max-width: 900px) {
  .ac-rules { min-width: 0 !important; }
  .ac-rules thead { display: none; }
  .ac-rules tr { display: grid; grid-template-columns: 34px 1fr; padding: 12px 0; border-bottom: 1px solid ${C.line}; }
  .ac-rules-ro tr { grid-template-columns: 1fr; }
  .ac-rules td { display: block; border: 0 !important; padding: 4px 4px !important; }
  .ac-rules-edit td:nth-child(n+3) { grid-column: 2; }
  .ac-rules td[data-label]::before { content: attr(data-label); display: block; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: ${C.muted}; margin-bottom: 4px; }
  .ac-rules td:empty { display: none; }
  .ac-rules input[type="checkbox"] { width: 22px !important; height: 22px !important; }
  .ac-rules input[type="number"], .ac-limits input[type="number"], .ac-rules select { min-height: 38px !important; font-size: 16px !important; }
  .ac-rules [role="group"] button { min-height: 32px; padding: 0 12px !important; }
  .ac-rules [role="group"] { max-width: none !important; }
  .ac-settings-actions button { min-height: 40px !important; }
}`;

type Draft = Record<string, { enabled: boolean; days: string; threshold: string; severity: string; sentTo: string[] }>;
const toDraft = (rules: AlertRuleView[]): Draft =>
  Object.fromEntries(rules.map((r) => [r.key, { enabled: r.enabled, days: r.days === null ? "" : String(r.days), threshold: r.threshold === null ? "" : String(r.threshold), severity: r.severity, sentTo: [...r.sentTo] }]));

/** A number field's error, or null when fine. */
function rangeError(v: string, range: [number, number] | null): string | null {
  if (!range) return null;
  if (!/^\d+$/.test(v.trim())) return `Enter a whole number from ${range[0]} to ${range[1]}`;
  const n = Number(v);
  return n < range[0] || n > range[1] ? `From ${range[0]} to ${range[1]}` : null;
}

function firesAfter(r: AlertRuleView) {
  if (r.kind === "update") return "As it happens";
  const parts = [r.days !== null ? `${r.days} ${dayWord(r.days, r.daysLabel ?? "days")}` : "", r.threshold !== null ? `${r.threshold} ${r.thresholdLabel ?? ""}` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "As it happens";
}

// ── Rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────

function ReadOnlyRules({ rules }: { rules: AlertRuleView[] }) {
  return (
    <table className="ac-rules ac-rules-ro" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: C.text }}>
      <thead><tr>{["Trigger", "Fires after", "Sent to", "Severity", ""].map((h) => <th key={h} style={{ ...cell, textAlign: "left", fontWeight: 500, color: C.muted }}>{h}</th>)}</tr></thead>
      <tbody>{rules.filter((r) => r.kind !== "setting").map((r) => (
        <tr key={r.key} style={{ opacity: r.enabled ? 1 : 0.5 }}>
          <td style={cell}>{r.label}</td>
          <td data-label="Fires after" style={{ ...cell, color: C.muted }}>{firesAfter(r)}</td>
          <td data-label="Sent to" style={cell}>{r.fixedRecipients ?? r.sentTo.map((s) => recipientLabel(r.key, s)).join(", ")}</td>
          <td data-label="Severity" style={cell}><span style={{ color: SEV_COLOR[r.severity], fontWeight: 600, fontSize: 12 }}>{SEV_LABEL[r.severity]}</span></td>
          <td style={{ ...cell, color: C.muted, fontSize: 12 }}>{r.enabled ? "" : "Off"}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

function RuleEditor({ rules }: { rules: AlertRuleView[] }) {
  const original = useMemo(() => toDraft(rules), [rules]);
  const [draft, setDraft] = useState<Draft>(original);
  const save = useSaveAlertRules();
  const set = (key: string, patch: Partial<Draft[string]>) => setDraft((d) => ({ ...d, [key]: { ...d[key], ...patch } }));

  const errors: Record<string, string> = {};
  for (const r of rules) {
    const d = draft[r.key];
    if (!d) continue;
    const e = (r.daysRange && rangeError(d.days, r.daysRange)) || (r.thresholdRange && rangeError(d.threshold, r.thresholdRange)) || (r.kind !== "setting" && !r.fixedRecipients && d.sentTo.length === 0 ? "Send it to someone" : null);
    if (e) errors[r.key] = e;
  }
  const changed: AlertRulePatch[] = rules.flatMap((r) => {
    const d = draft[r.key], o = original[r.key];
    if (!d || !o) return [];
    const p: AlertRulePatch = { key: r.key };
    if (d.enabled !== o.enabled) p.enabled = d.enabled;
    if (r.daysRange && d.days !== o.days) p.days = Number(d.days);
    if (r.thresholdRange && d.threshold !== o.threshold) p.threshold = Number(d.threshold);
    if (r.kind !== "setting" && d.severity !== o.severity) p.severity = d.severity;
    if (r.kind !== "setting" && !r.fixedRecipients && [...d.sentTo].sort().join() !== [...o.sentTo].sort().join()) p.sentTo = d.sentTo;
    return Object.keys(p).length > 1 ? [p] : [];
  });
  const invalid = Object.keys(errors).length > 0;

  const onSave = () => save.mutate(changed, {
    onSuccess: (res) => { setDraft(toDraft(res.rules)); toast(`Saved ${changed.length} rule${changed.length === 1 ? "" : "s"}. Alerts now follow the new rules.`, "success"); },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not save the rules", "error"),
  });
  const toDefaults = () => setDraft((d) => {
    const next = { ...d };
    for (const r of rules) {
      const def = ALERT_RULE_DEFAULTS[r.key as AlertRuleKey];
      next[r.key] = { enabled: def.enabled, days: def.days === null ? "" : String(def.days), threshold: def.threshold === null ? "" : String(def.threshold), severity: def.severity, sentTo: [...def.sentTo] };
    }
    return next;
  });

  const esc = rules.find((r) => r.kind === "setting");
  const escD = esc ? draft[esc.key] : undefined;

  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table className="ac-rules ac-rules-edit" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: C.text, minWidth: 720 }} data-testid="rules-editor">
          <thead><tr>{["On", "Trigger", "Fires after", "Sent to", "Severity"].map((h) => <th key={h} style={{ ...cell, textAlign: "left", fontWeight: 500, color: C.muted }}>{h}</th>)}</tr></thead>
          <tbody>{rules.filter((r) => r.kind !== "setting").map((r) => {
            const d = draft[r.key];
            if (!d) return null;
            const dirty = changed.some((c) => c.key === r.key);
            return (
              <tr key={r.key} data-rule={r.key} style={{ background: dirty ? "rgba(111,220,149,0.05)" : undefined }}>
                <td style={cell}><input type="checkbox" checked={d.enabled} onChange={(e) => set(r.key, { enabled: e.target.checked })} aria-label={`${r.label}: on`} style={{ accentColor: C.green, width: 16, height: 16 }} /></td>
                <td style={{ ...cell, opacity: d.enabled ? 1 : 0.5 }}>
                  {r.label}
                  {r.feature && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>Needs {FEATURE_NAME[r.feature] ?? r.feature}</div>}
                </td>
                <td data-label="Fires after" style={{ ...cell, opacity: d.enabled ? 1 : 0.5 }}>
                  {r.kind === "update" && !r.daysRange && !r.thresholdRange ? <span style={{ color: C.muted }}>As it happens</span> : (
                    <div style={{ display: "grid", gap: 6 }}>
                      {r.daysRange && (
                        <label style={{ display: "flex", alignItems: "center", gap: 6, color: C.muted, fontSize: 12 }}>
                          <input type="number" inputMode="numeric" min={r.daysRange[0]} max={r.daysRange[1]} value={d.days} onChange={(e) => set(r.key, { days: e.target.value })}
                            aria-label={`${r.label}: ${r.daysLabel}`} style={{ ...num, borderColor: rangeError(d.days, r.daysRange) ? C.red : C.line }} />
                          {dayWord(Number(d.days), r.daysLabel ?? "days")}
                        </label>
                      )}
                      {r.thresholdRange && (
                        <label style={{ display: "flex", alignItems: "center", gap: 6, color: C.muted, fontSize: 12 }}>
                          <input type="number" inputMode="numeric" min={r.thresholdRange[0]} max={r.thresholdRange[1]} value={d.threshold} onChange={(e) => set(r.key, { threshold: e.target.value })}
                            aria-label={`${r.label}: ${r.thresholdLabel}`} style={{ ...num, borderColor: rangeError(d.threshold, r.thresholdRange) ? C.red : C.line }} />
                          {r.thresholdLabel}
                        </label>
                      )}
                      {errors[r.key] && <span role="alert" style={{ color: C.red, fontSize: 11 }}>{errors[r.key]}</span>}
                    </div>
                  )}
                </td>
                <td data-label="Sent to" style={{ ...cell, opacity: d.enabled ? 1 : 0.5 }}>
                  {r.fixedRecipients ? <span style={{ color: C.muted, fontSize: 12 }}>{r.fixedRecipients}</span> : (
                  <div role="group" aria-label={`${r.label}: sent to`} style={{ display: "flex", flexWrap: "wrap", gap: 4, maxWidth: 220 }}>
                    {ALERT_RECIPIENTS.map((p) => {
                      const on = d.sentTo.includes(p);
                      return <button key={p} type="button" aria-pressed={on} style={chip(on)}
                        onClick={() => set(r.key, { sentTo: on ? d.sentTo.filter((x) => x !== p) : [...d.sentTo, p] })}>{recipientLabel(r.key, p)}</button>;
                    })}
                  </div>
                  )}
                </td>
                <td data-label="Severity" style={{ ...cell, opacity: d.enabled ? 1 : 0.5 }}>
                  <select value={d.severity} onChange={(e) => set(r.key, { severity: e.target.value })} aria-label={`${r.label}: severity`}
                    style={{ minHeight: 30, padding: "4px 8px", borderRadius: 6, background: "#0F0F0F", color: SEV_COLOR[d.severity], borderWidth: 1, borderStyle: "solid", borderColor: C.line, fontSize: 12, fontWeight: 600 }}>
                    {ALERT_SEVERITIES.map((s) => <option key={s} value={s} style={{ color: C.text }}>{SEV_LABEL[s]}</option>)}
                  </select>
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>

      {esc && escD && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 14, fontSize: 13, color: C.text }} data-testid="escalation">
          <input type="checkbox" checked={escD.enabled} onChange={(e) => set(esc.key, { enabled: e.target.checked })} aria-label="Move unresolved warnings up to critical" style={{ accentColor: C.green, width: 16, height: 16 }} />
          <span>Move an unresolved warning up to critical after</span>
          <input type="number" inputMode="numeric" min={esc.daysRange?.[0]} max={esc.daysRange?.[1]} value={escD.days} disabled={!escD.enabled}
            onChange={(e) => set(esc.key, { days: e.target.value })} aria-label="Days open before a warning becomes critical"
            style={{ ...num, borderColor: errors[esc.key] ? C.red : C.line, opacity: escD.enabled ? 1 : 0.5 }} />
          <span>days</span>
          {errors[esc.key] && <span role="alert" style={{ color: C.red, fontSize: 11 }}>{errors[esc.key]}</span>}
        </div>
      )}

      <div className="ac-settings-actions" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 14 }}>
        <button type="button" style={{ ...btn(true), opacity: changed.length && !invalid ? 1 : 0.45, cursor: changed.length && !invalid ? "pointer" : "default" }}
          disabled={!changed.length || invalid || save.isPending} onClick={onSave} data-testid="rules-save">
          {save.isPending ? "Saving…" : changed.length ? `Save ${changed.length} change${changed.length === 1 ? "" : "s"}` : "No changes"}
        </button>
        <button type="button" style={btn()} disabled={!changed.length || save.isPending} onClick={() => setDraft(original)}>Undo changes</button>
        <button type="button" style={btn()} disabled={save.isPending} onClick={toDefaults} title="Fill in the original settings; nothing is saved until you press Save"><RotateCcw size={13} />Back to defaults</button>
        {invalid && <span style={{ color: C.red, fontSize: 12 }}>Fix the fields marked in red first.</span>}
      </div>
    </div>
  );
}

// ── Project inactivity limits (Admin) ───────────────────────────────────────────────────────────────────────────────

function ProjectLimitRow({ p, firmDays }: { p: ProjectInactivityLimit; firmDays: number }) {
  const [v, setV] = useState(p.alertInactiveDays === null ? "" : String(p.alertInactiveDays));
  const m = useSetProjectInactiveDays();
  const current = p.alertInactiveDays === null ? "" : String(p.alertInactiveDays);
  const err = v.trim() === "" ? null : rangeError(v, [1, 365]);
  const commit = () => {
    if (err || v.trim() === current) return;
    const days = v.trim() === "" ? null : Number(v);
    m.mutate({ projectId: p.id, days }, {
      onSuccess: () => toast(days === null ? `${p.name}: back to the firm default (${firmDays} days)` : `${p.name}: inactive after ${days} days`, "success"),
      onError: (e) => { setV(current); toast(e instanceof Error ? e.message : "Could not save the limit", "error"); },
    });
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 0", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line }} data-testid="project-limit">
      <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: C.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.name}>{p.name}</span>
      <input type="number" inputMode="numeric" min={1} max={365} value={v} placeholder={String(firmDays)} onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setV(current); }}
        aria-label={`${p.name}: days without activity before an alert (blank = firm default)`} aria-invalid={!!err}
        style={{ ...num, borderColor: err ? C.red : p.alertInactiveDays !== null ? `${C.green}88` : C.line }} disabled={m.isPending} />
      <span style={{ fontSize: 12, color: C.muted, width: 34 }}>days</span>
      {p.alertInactiveDays !== null && (
        <button type="button" style={{ ...btn(), minHeight: 26, padding: "0 8px", fontSize: 11 }} disabled={m.isPending}
          onClick={() => { setV(""); m.mutate({ projectId: p.id, days: null }, { onSuccess: () => toast(`${p.name}: back to the firm default (${firmDays} days)`, "success") }); }}
          aria-label={`${p.name}: use the firm default`}>Default</button>
      )}
    </div>
  );
}

function ProjectLimits({ projects, firmDays }: { projects: ProjectInactivityLimit[]; firmDays: number }) {
  const [q, setQ] = useState("");
  const custom = projects.filter((p) => p.alertInactiveDays !== null).length;
  const needle = q.trim().toLowerCase();
  const list = projects.filter((p) => !needle || p.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(b.alertInactiveDays !== null) - Number(a.alertInactiveDays !== null) || a.name.localeCompare(b.name));
  return (
    <div style={card} className="ac-limits" data-testid="project-limits">
      <div style={label}>Project inactivity limits</div>
      <div style={{ fontSize: 12, color: C.muted, margin: "6px 0 10px" }}>
        A project with no activity for this many days raises an alert. Blank uses the firm default ({firmDays} days). {custom ? `${custom} project${custom === 1 ? " has" : "s have"} its own limit.` : ""}
      </div>
      <label style={{ position: "relative", display: "flex", alignItems: "center", marginBottom: 4 }}>
        <Search size={13} style={{ position: "absolute", left: 10, color: C.muted }} aria-hidden="true" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project" aria-label="Find a project"
          style={{ width: "100%", minHeight: 32, padding: "6px 10px 6px 28px", borderRadius: 8, background: "#0F0F0F", color: C.text, borderWidth: 1, borderStyle: "solid", borderColor: C.line, fontSize: 12 }} />
      </label>
      <div style={{ maxHeight: 320, overflowY: "auto" }}>
        {list.length === 0 ? <div style={{ color: C.muted, fontSize: 12, padding: "10px 0" }}>{projects.length ? "No project matches." : "No active projects."}</div>
          : list.map((p) => <ProjectLimitRow key={`${p.id}:${p.alertInactiveDays}`} p={p} firmDays={firmDays} />)}
      </div>
    </div>
  );
}

// ── Tab ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const DELIVERY = [["In-app alerts and the header bell", true], ["Daily email digest", false], ["Instant email for critical alerts", false], ["Push to phone", false]] as const;

export function AlertRulesSettings({ firmId, snoozed }: { firmId: string; snoozed: number }) {
  const { data, isLoading, error } = useAlertRules(firmId);
  const esc = data?.rules.find((r) => r.key === "escalation");
  const firmDays = data?.rules.find((r) => r.key === "project_inactive")?.days ?? 7;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14, alignItems: "start" }}>
      <style>{RULES_CSS}</style>
      <div style={{ ...card, gridColumn: "1 / -1", minWidth: 0 }} data-testid="rules-table">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <div style={label}>Alert rules</div>
          {data && !data.canEdit && <span style={{ fontSize: 12, color: C.muted }}>Only an Admin can change these rules.</span>}
        </div>
        <div style={{ marginTop: 8 }}>
          {isLoading ? <div style={{ color: C.muted, fontSize: 13 }}>Loading…</div>
            : error || !data ? <div style={{ color: C.red, fontSize: 13 }}>Could not load the rules.</div>
            : data.canEdit ? <RuleEditor key={data.rules.map((r) => `${r.key}${r.enabled}${r.days}${r.threshold}${r.severity}${r.sentTo}`).join("|")} rules={data.rules} />
            : <ReadOnlyRules rules={data.rules} />}
        </div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 12 }}>
          {data && !data.canEdit && (esc?.enabled ? `Unresolved warnings move up to critical after ${esc.days} days. ` : "Unresolved alerts do not move up a level. ")}
          Day counts for untouched tasks skip weekends, holidays and office leave days. Alerts are worked out from live data, so a change applies at once.
        </div>
      </div>
      {data?.canEdit && <ProjectLimits projects={data.projects} firmDays={firmDays} />}
      <div style={{ display: "grid", gap: 14 }}>
        <div style={card} data-testid="delivery">
          <div style={label}>Delivery</div>
          {DELIVERY.map(([l, on]) => (
            <div key={l} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "10px 0", borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: C.line, opacity: on ? 1 : 0.5 }}>
              <span style={{ fontSize: 13, color: C.text }}>{l}</span>
              <span role="switch" aria-checked={on} aria-disabled={!on || undefined} aria-label={l}
                style={{ width: 34, height: 18, borderRadius: 9, background: on ? C.green : "#2A2A2A", position: "relative", flex: "none", cursor: "not-allowed" }}
                title={on ? "Always on" : "Not available yet"}>
                <span style={{ position: "absolute", top: 2, left: on ? 18 : 2, width: 14, height: 14, borderRadius: "50%", background: on ? "#0B0B0B" : "#555" }} />
              </span>
            </div>
          ))}
          <div style={{ fontSize: 11, color: C.muted, marginTop: 8 }}>Email and phone delivery are not built yet.</div>
        </div>
        <div style={card}>
          <div style={label}>Snoozed</div>
          <div style={{ fontSize: 28, fontWeight: 700, color: C.text, marginTop: 6 }}>{snoozed}</div>
          <div style={{ fontSize: 12, color: C.muted }}>Your alerts hidden until tomorrow</div>
        </div>
      </div>
    </div>
  );
}
