"use client";

/**
 * Attendance → Leave Balances (docs/ME_TAB_PLAN.md step 2). One table: each person, each type, "left / allowed". Click a person
 * for the detail and the two actions: Change allowance (Admin) and Extra leave (Admin; Team Lead for their team when the firm
 * allows it). Numbers come from GET /api/v1/leave/balances (the one balance formula).
 */
import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Drawer } from "@/components/shared/Drawer";
import { toast } from "@/lib/store/toast.store";
import type { LeaveBalanceRow } from "@/lib/leave-balance";
import { fmtDays, useLeaveBalances, useLeavePolicyMutations, usePersonLeave } from "@/hooks/useLeavePolicy";

const C = {
  card: "#141414",
  border: "rgba(255, 255, 255, 0.06)",
  text: "#FFFFFF",
  soft: "#CFCAC4",
  muted: "#8A8580",
  green: "#9FE8B5",
  amber: "#FFC38A",
  red: "#FF9A8F",
};
const field: React.CSSProperties = {
  width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #2B2B2B", background: "#0D0D0D", color: "#FFFFFF",
  fontSize: 13, fontFamily: "var(--font-sans)", boxSizing: "border-box",
};
const fieldLabel: React.CSSProperties = { display: "block", fontSize: 11, fontWeight: 500, marginBottom: 6, color: C.soft };

/** "9 / 21" for a limited type (allowed includes carried forward and extra), "3 taken" for a no-limit one. */
function cellText(r: LeaveBalanceRow) {
  // Pending days show for every type, also the ones with no limit (LEAVE-02).
  if (!r.limited) return { main: `${fmtDays(r.taken)} taken`, sub: r.pending ? `${fmtDays(r.pending)} pending` : "", color: C.soft };
  const total = (r.allowed ?? 0) + r.carried + r.extra;
  const left = r.left ?? 0;
  return { main: `${fmtDays(left)} / ${fmtDays(total)}`, sub: r.pending ? `${fmtDays(r.pending)} pending` : "", color: left < 0 ? C.red : left === 0 ? C.amber : C.text };
}

export function LeaveBalancesTab({ firmId }: { firmId: string }) {
  const [year, setYear] = useState<number | undefined>(undefined);
  const [openUserId, setOpenUserId] = useState<string | null>(null);
  const { data, isLoading, isError } = useLeaveBalances(firmId, year);

  const shownTypes = useMemo(() => {
    if (!data) return [];
    // switched-off types still show when somebody used them this year
    return data.policy.types.filter((t) => t.active || data.people.some((p) => p.rows.some((r) => r.code === t.code && (r.taken || r.pending))));
  }, [data]);

  const currentYear = data?.policy.currentYear;
  const shownYear = data?.year;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }} data-testid="leave-balances">
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "20px 22px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 500, color: C.text }}>Leave balances</div>
            <div style={{ fontSize: 12, color: C.soft }}>Left / allowed per type. Allowed includes days carried forward and extra leave. Click a person for the detail.</div>
          </div>
          {shownYear !== undefined && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button type="button" className="ib" aria-label="Previous leave year" onClick={() => setYear(shownYear - 1)} style={{ width: 36, height: 36 }}>
                <ChevronLeft size={16} />
              </button>
              <span style={{ fontSize: 13, color: C.text, minWidth: 70, textAlign: "center", fontVariantNumeric: "tabular-nums" }}>{data?.yearLabel}</span>
              <button type="button" className="ib" aria-label="Next leave year" onClick={() => setYear(shownYear + 1)} disabled={currentYear !== undefined && shownYear >= currentYear + 1} style={{ width: 36, height: 36 }}>
                <ChevronRight size={16} />
              </button>
              {currentYear !== undefined && shownYear !== currentYear && (
                <button type="button" className="b" onClick={() => setYear(undefined)} style={{ minHeight: 34, padding: "0 12px", fontSize: 12, background: "transparent", border: "1px solid rgba(255,255,255,0.12)", color: C.soft }}>
                  This year
                </button>
              )}
            </div>
          )}
        </div>

        {isLoading ? (
          <div style={{ padding: 24, textAlign: "center", color: C.muted }}>Loading balances…</div>
        ) : isError || !data ? (
          <div style={{ padding: 24, textAlign: "center", color: C.red }}>Could not load leave balances.</div>
        ) : data.people.length === 0 ? (
          <div style={{ padding: 24, textAlign: "center", color: C.muted }}>No one to show.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ color: C.muted, borderBottom: `1px solid ${C.border}`, background: "rgba(0, 0, 0, 0.22)", textAlign: "left" }}>
                  <th style={{ padding: "10px 16px", fontWeight: 500, fontSize: 12 }}>Team member</th>
                  {shownTypes.map((t) => (
                    <th key={t.code} style={{ padding: "10px 12px", fontWeight: 500, fontSize: 12, whiteSpace: "nowrap" }}>
                      {t.name}
                      {t.yearlyDays === null && <span style={{ color: C.muted, fontWeight: 400 }}> · no limit</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.people.map(({ user, rows }) => (
                  <tr
                    key={user.id}
                    onClick={() => setOpenUserId(user.id)}
                    style={{ borderBottom: "1px solid rgba(255, 255, 255, 0.04)", cursor: "pointer" }}
                    className="hover:bg-white/[0.03]"
                  >
                    <td style={{ padding: "12px 16px" }}>
                      <button type="button" onClick={(e) => { e.stopPropagation(); setOpenUserId(user.id); }} style={{ background: "none", border: "none", padding: 0, color: C.text, fontWeight: 500, fontSize: 13, cursor: "pointer", textAlign: "left" }}>
                        {user.name}
                      </button>
                      <div style={{ fontSize: 11, color: C.muted, textTransform: "capitalize" }}>{user.designation || user.role.replace("_", " ")}</div>
                    </td>
                    {shownTypes.map((t) => {
                      const r = rows.find((x) => x.code === t.code);
                      const c = r ? cellText(r) : { main: "—", sub: "", color: C.muted };
                      return (
                        <td key={t.code} data-label={t.name} style={{ padding: "12px 12px", fontVariantNumeric: "tabular-nums" }}>
                          <span style={{ color: c.color }}>{c.main}</span>
                          {c.sub && <div style={{ fontSize: 11, color: C.amber }}>{c.sub}</div>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <PersonLeaveDrawer firmId={firmId} userId={openUserId} year={data?.year} onClose={() => setOpenUserId(null)} />
    </div>
  );
}

function PersonLeaveDrawer({ firmId, userId, year, onClose }: { firmId: string; userId: string | null; year?: number; onClose: () => void }) {
  const { data, isLoading } = usePersonLeave(firmId, userId, year);
  const { setAllowance, addAdjustment } = useLeavePolicyMutations();
  const [mode, setMode] = useState<"none" | "allowance" | "extra">("none");
  const [typeCode, setTypeCode] = useState("annual");
  const [days, setDays] = useState("");
  const [sign, setSign] = useState<1 | -1>(1);
  const [reason, setReason] = useState("");

  const limitedTypes = (data?.policy.types ?? []).filter((t) => t.yearlyDays !== null && t.active);
  const typeName = (code: string) => data?.policy.types.find((t) => t.code === code)?.name ?? code;

  const open = (m: "allowance" | "extra") => {
    setMode(m);
    const first = limitedTypes[0]?.code ?? "annual";
    setTypeCode(first);
    const row = data?.rows.find((r) => r.code === first);
    setDays(m === "allowance" && row?.allowed !== null && row?.allowed !== undefined ? String(row.allowed) : "");
    setSign(1);
    setReason("");
  };
  const close = () => { setMode("none"); onClose(); };

  const submit = async () => {
    if (!data || !userId) return;
    const n = Number(days);
    if (days.trim() === "" || !Number.isFinite(n) || n < 0) return toast("Enter the number of days", "error");
    try {
      if (mode === "allowance") {
        await setAllowance.mutateAsync({ userId, typeCode, year: data.year, days: n });
        toast(`${typeName(typeCode)} allowance changed`, "success");
      } else {
        if (n === 0) return toast("Enter the days to give or take back", "error");
        if (!reason.trim()) return toast("A reason is required", "error");
        await addAdjustment.mutateAsync({ userId, typeCode, year: data.year, days: sign * n, reason: reason.trim() });
        toast(sign > 0 ? "Extra leave given" : "Days taken back", "success");
      }
      setMode("none");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    }
  };

  const busy = setAllowance.isPending || addAdjustment.isPending;

  return (
    <Drawer open={!!userId} onClose={close} title={data ? `${data.user.name} · leave ${data.yearLabel}` : "Leave"} width={480}>
      {isLoading || !data ? (
        <div style={{ padding: 20, color: "var(--color-text-muted)", fontSize: 13 }}>Loading…</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 18, padding: "4px 0 20px" }} data-testid="person-leave">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10 }}>
            {data.rows.filter((r) => r.limited || r.taken || r.pending || data.policy.types.find((t) => t.code === r.code)?.active).map((r) => (
              <div key={r.code} style={{ border: "1px solid var(--color-border)", borderRadius: 10, padding: "12px 14px", background: "var(--color-bg-input)" }}>
                <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{r.name}</div>
                {r.limited ? (
                  <>
                    <div style={{ fontSize: 20, fontWeight: 600, color: (r.left ?? 0) < 0 ? C.red : "var(--color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                      {fmtDays(r.left)} <span style={{ fontSize: 12, fontWeight: 400, color: "var(--color-text-muted)" }}>left</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--color-text-muted)", lineHeight: 1.6, fontVariantNumeric: "tabular-nums" }}>
                      {fmtDays(r.allowed)} allowed
                      {r.carried ? ` + ${fmtDays(r.carried)} carried` : ""}
                      {r.extra ? ` ${r.extra > 0 ? "+" : "−"} ${fmtDays(Math.abs(r.extra))} extra` : ""}
                      {` − ${fmtDays(r.taken)} taken`}
                      {r.pending ? <span style={{ color: C.amber }}> · {fmtDays(r.pending)} pending</span> : null}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 20, fontWeight: 600, color: "var(--color-text-primary)", fontVariantNumeric: "tabular-nums" }}>
                    {fmtDays(r.taken)} <span style={{ fontSize: 12, fontWeight: 400, color: "var(--color-text-muted)" }}>taken{r.pending ? ` · ${fmtDays(r.pending)} pending` : ""}</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          {(data.canSetAllowance || data.canGrant) && limitedTypes.length > 0 && mode === "none" && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {data.canSetAllowance && (
                <button type="button" className="b" onClick={() => open("allowance")} style={{ minHeight: 40, padding: "0 16px", background: "transparent", border: "1px solid var(--color-border)", color: "var(--color-text-primary)", fontSize: 13 }}>
                  Change allowance
                </button>
              )}
              {data.canGrant && (
                <button type="button" className="b" onClick={() => open("extra")} style={{ minHeight: 40, padding: "0 16px", background: "#2F7556", color: "#FFFFFF", fontWeight: 600, fontSize: 13 }}>
                  Extra leave
                </button>
              )}
            </div>
          )}

          {mode !== "none" && (
            <div style={{ border: "1px solid var(--color-border)", borderRadius: 10, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--color-text-primary)" }}>
                {mode === "allowance" ? `Change allowance for ${data.yearLabel}` : `Extra leave for ${data.yearLabel}`}
              </div>
              <div>
                <label style={fieldLabel} htmlFor="leave-adj-type">Leave type</label>
                <select
                  id="leave-adj-type"
                  value={typeCode}
                  onChange={(e) => {
                    setTypeCode(e.target.value);
                    const row = data.rows.find((r) => r.code === e.target.value);
                    if (mode === "allowance") setDays(row?.allowed !== null && row?.allowed !== undefined ? String(row.allowed) : "");
                  }}
                  style={field}
                >
                  {limitedTypes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
                </select>
              </div>
              {mode === "extra" && (
                <div style={{ display: "flex", gap: 6 }}>
                  {([1, -1] as const).map((s) => (
                    <button key={s} type="button" onClick={() => setSign(s)} className="b"
                      style={{ minHeight: 36, padding: "0 14px", fontSize: 12, borderRadius: 99, border: sign === s ? "1px solid rgba(255,255,255,0.3)" : "1px solid rgba(255,255,255,0.08)", background: sign === s ? "rgba(255,255,255,0.12)" : "transparent", color: sign === s ? "#FFFFFF" : C.muted }}>
                      {s > 0 ? "Give days" : "Take back days"}
                    </button>
                  ))}
                </div>
              )}
              <div>
                <label style={fieldLabel} htmlFor="leave-adj-days">{mode === "allowance" ? "Allowed days this leave year" : "Days"}</label>
                <input id="leave-adj-days" type="number" min={0} max={366} step={0.5} value={days} onChange={(e) => setDays(e.target.value)} style={field} />
                {mode === "allowance" && (
                  <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 4 }}>
                    Replaces the firm&apos;s {fmtDays(data.policy.types.find((t) => t.code === typeCode)?.yearlyDays)} days for this person only (e.g. someone who joined mid-year).
                  </div>
                )}
              </div>
              {mode === "extra" && (
                <div>
                  <label style={fieldLabel} htmlFor="leave-adj-reason">Reason *</label>
                  <input id="leave-adj-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Worked on a holiday" style={field} />
                  <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 4 }}>Entries are kept for good: a mistake is fixed by an opposite entry.</div>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="b" onClick={() => setMode("none")} style={{ minHeight: 40, padding: "0 16px", background: "transparent", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", fontSize: 13 }}>
                  Cancel
                </button>
                <button type="button" className="b" disabled={busy} onClick={submit} style={{ minHeight: 40, padding: "0 18px", background: "#2F7556", color: "#FFFFFF", fontWeight: 600, fontSize: 13, opacity: busy ? 0.7 : 1 }}>
                  {busy ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          )}

          {(data.adjustments.length > 0 || data.allowances.length > 0) && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-muted)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 8 }}>History</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  ...data.adjustments.map((a) => ({ id: a.id, at: a.createdAt, text: `${a.days > 0 ? "+" : "−"}${fmtDays(Math.abs(a.days))} ${typeName(a.typeCode)}: ${a.reason}`, by: a.givenBy.name, color: a.days > 0 ? C.green : C.red })),
                  ...data.allowances.map((a) => ({ id: a.id, at: a.createdAt, text: `${typeName(a.typeCode)} allowance set to ${fmtDays(a.days)}`, by: a.setBy.name, color: "var(--color-text-primary)" })),
                ]
                  .sort((x, y) => (x.at < y.at ? 1 : -1))
                  .map((h) => (
                    <div key={h.id} style={{ fontSize: 12, borderBottom: "1px solid var(--color-border)", paddingBottom: 8 }}>
                      <div style={{ color: h.color }}>{h.text}</div>
                      <div style={{ color: "var(--color-text-muted)", fontSize: 11 }}>{h.by} · {new Date(h.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
