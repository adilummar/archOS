"use client";

/**
 * Settings → Leave policy (docs/ME_TAB_PLAN.md, "Leave system design"). One small screen: leave year, leave types with days per
 * year and carry forward, half days, what happens over balance, who gives extra leave. Every option has a default, so a firm
 * that changes nothing still works.
 */
import React, { useState } from "react";
import { Plus, Save } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { useLeavePolicy, useLeavePolicyMutations, type LeavePolicyDto } from "@/hooks/useLeavePolicy";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

interface TypeDraft {
  code?: string;
  name: string;
  yearlyDays: string; // "" = no limit
  carryForwardMax: string;
  active: boolean;
}

const card: React.CSSProperties = {
  background: "var(--color-bg-card)",
  border: "1px solid var(--color-border)",
  borderRadius: 14,
  padding: "24px 28px",
};
const label: React.CSSProperties = {
  display: "block",
  fontSize: "var(--text-xs)",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  marginBottom: 6,
};
const input: React.CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-input)",
  color: "var(--color-text-primary)",
  fontSize: "var(--text-sm)",
  outline: "none",
  boxSizing: "border-box",
};
const hint: React.CSSProperties = { fontSize: "var(--text-xs)", color: "var(--color-text-muted)", margin: "4px 0 0", lineHeight: 1.5 };
const radioRow: React.CSSProperties = { display: "flex", alignItems: "flex-start", gap: 8, fontSize: "var(--text-sm)", color: "var(--color-text-primary)", cursor: "pointer", minHeight: 32 };

const toDraft = (p: LeavePolicyDto): TypeDraft[] =>
  p.types.map((t) => ({
    code: t.code,
    name: t.name,
    yearlyDays: t.yearlyDays === null ? "" : String(t.yearlyDays),
    carryForwardMax: t.carryForwardMax ? String(t.carryForwardMax) : "0",
    active: t.active,
  }));

export function LeavePolicySection() {
  const firmId = useAuthStore((s) => s.firm?.id) || "";
  const { data: policy, isLoading } = useLeavePolicy(firmId);
  if (isLoading || !policy) {
    return <div style={{ ...card, color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>Loading leave policy…</div>;
  }
  // a fresh form whenever the saved policy changes (after a save, or another Admin's change)
  return <LeavePolicyForm key={JSON.stringify(policy)} policy={policy} />;
}

function LeavePolicyForm({ policy }: { policy: LeavePolicyDto }) {
  const { savePolicy } = useLeavePolicyMutations();
  const [startMonth, setStartMonth] = useState(policy.leaveYearStartMonth);
  const [types, setTypes] = useState<TypeDraft[]>(() => toDraft(policy));
  const [halfDays, setHalfDays] = useState(policy.allowHalfDayLeave);
  const [overBalance, setOverBalance] = useState<"warn" | "block">(policy.leaveOverBalance);
  const [grantBy, setGrantBy] = useState<"admin" | "admin_and_lead">(policy.leaveGrantBy);

  const setType = (i: number, patch: Partial<TypeDraft>) => setTypes((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  const handleSave = async () => {
    for (const t of types) {
      if (!t.name.trim()) return toast("Each leave type needs a name", "error");
    }
    try {
      await savePolicy.mutateAsync({
        leaveYearStartMonth: startMonth,
        allowHalfDayLeave: halfDays,
        leaveOverBalance: overBalance,
        leaveGrantBy: grantBy,
        types: types.map((t) => ({
          code: t.code,
          name: t.name.trim(),
          yearlyDays: t.yearlyDays.trim() === "" ? null : Number(t.yearlyDays),
          carryForwardMax: t.yearlyDays.trim() === "" ? 0 : Number(t.carryForwardMax || 0),
          active: t.active,
        })),
      });
      toast("Leave policy saved", "success");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Could not save the leave policy", "error");
    }
  };

  return (
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 22 }} data-testid="leave-policy">
      <div>
        <div style={{ fontSize: "var(--text-base, 15px)", fontWeight: 600, color: "var(--color-text-primary)" }}>Leave policy</div>
        <p style={hint}>
          Only Annual days come off the Annual balance. Sick, casual and unpaid days are always counted, and come off their own
          number only when you give that type days per year. Change one person&apos;s allowance or give extra leave on Attendance → Leave Balances.
        </p>
      </div>

      <div style={{ maxWidth: 280 }}>
        <label style={label} htmlFor="leave-year-start">Leave year starts in</label>
        <select id="leave-year-start" value={startMonth} onChange={(e) => setStartMonth(Number(e.target.value))} style={input}>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>{m}</option>
          ))}
        </select>
        <p style={hint}>Current leave year: {policy.currentYearLabel}. April gives an April–March year.</p>
      </div>

      <div>
        <span style={label}>Leave types</span>
        <div className="m-scroll" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--text-sm)", minWidth: 520 }}>
            <thead>
              <tr style={{ color: "var(--color-text-muted)", textAlign: "left", fontSize: "var(--text-xs)" }}>
                <th style={{ padding: "6px 8px 6px 0", fontWeight: 500 }}>Name</th>
                <th style={{ padding: "6px 8px", fontWeight: 500, width: 130 }}>Days per year</th>
                <th style={{ padding: "6px 8px", fontWeight: 500, width: 140 }}>Carry forward up to</th>
                <th style={{ padding: "6px 0 6px 8px", fontWeight: 500, width: 60 }}>On</th>
              </tr>
            </thead>
            <tbody>
              {types.map((t, i) => (
                <tr key={t.code ?? `new-${i}`} style={{ borderTop: "1px solid var(--color-border)", opacity: t.active ? 1 : 0.55 }}>
                  <td style={{ padding: "8px 8px 8px 0" }}>
                    <input aria-label="Leave type name" value={t.name} maxLength={40} onChange={(e) => setType(i, { name: e.target.value })} style={input} />
                  </td>
                  <td style={{ padding: 8 }}>
                    <input
                      aria-label={`Days per year for ${t.name}`}
                      type="number" min={0} max={366} step={0.5} placeholder="No limit"
                      value={t.yearlyDays}
                      onChange={(e) => setType(i, { yearlyDays: e.target.value })}
                      style={input}
                    />
                  </td>
                  <td style={{ padding: 8 }}>
                    <input
                      aria-label={`Carry forward for ${t.name}`}
                      type="number" min={0} max={366} step={0.5}
                      disabled={t.yearlyDays.trim() === ""}
                      title={t.yearlyDays.trim() === "" ? "Only a type with days per year can carry days forward" : undefined}
                      value={t.yearlyDays.trim() === "" ? "" : t.carryForwardMax}
                      onChange={(e) => setType(i, { carryForwardMax: e.target.value })}
                      style={{ ...input, opacity: t.yearlyDays.trim() === "" ? 0.5 : 1 }}
                    />
                  </td>
                  <td style={{ padding: "8px 0 8px 8px" }}>
                    <input aria-label={`${t.name} switched on`} type="checkbox" checked={t.active} onChange={(e) => setType(i, { active: e.target.checked })} style={{ width: 18, height: 18 }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={hint}>Blank days per year = no limit, only counted. Carry forward 0 = unused days lapse at the end of the leave year. A type in use cannot be deleted: switch it off instead.</p>
        {types.length < 12 && (
          <button
            type="button"
            onClick={() => setTypes((ts) => [...ts, { name: "", yearlyDays: "", carryForwardMax: "0", active: true }])}
            style={{ marginTop: 10, display: "inline-flex", alignItems: "center", gap: 6, background: "transparent", border: "1px solid var(--color-border)", color: "var(--color-text-secondary)", borderRadius: "var(--radius-sm)", padding: "6px 12px", fontSize: "var(--text-sm)", cursor: "pointer", minHeight: 36 }}
          >
            <Plus size={14} /> Add leave type
          </button>
        )}
      </div>

      <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 18, display: "grid", gap: 18, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
        <div>
          <span style={label}>Half-day leave</span>
          <label style={radioRow}>
            <input type="checkbox" checked={halfDays} onChange={(e) => setHalfDays(e.target.checked)} style={{ marginTop: 3 }} />
            Allowed (first or second half of one day)
          </label>
        </div>
        <div>
          <span style={label}>Asking for more than is left</span>
          <label style={radioRow}>
            <input type="radio" name="over-balance" checked={overBalance === "warn"} onChange={() => setOverBalance("warn")} style={{ marginTop: 3 }} />
            Allowed, the approver sees a warning
          </label>
          <label style={radioRow}>
            <input type="radio" name="over-balance" checked={overBalance === "block"} onChange={() => setOverBalance("block")} style={{ marginTop: 3 }} />
            Not allowed
          </label>
        </div>
        <div>
          <span style={label}>Who can give extra leave</span>
          <label style={radioRow}>
            <input type="radio" name="grant-by" checked={grantBy === "admin"} onChange={() => setGrantBy("admin")} style={{ marginTop: 3 }} />
            Admin only
          </label>
          <label style={radioRow}>
            <input type="radio" name="grant-by" checked={grantBy === "admin_and_lead"} onChange={() => setGrantBy("admin_and_lead")} style={{ marginTop: 3 }} />
            Admin, and Team Leads for their own team
          </label>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          onClick={handleSave}
          disabled={savePolicy.isPending}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, background: "var(--color-accent)", color: "#080808", border: "none", fontWeight: 600, borderRadius: "var(--radius-sm)", padding: "0 18px", minHeight: 40, fontSize: "var(--text-sm)", cursor: "pointer", opacity: savePolicy.isPending ? 0.7 : 1 }}
        >
          <Save size={14} strokeWidth={2} /> {savePolicy.isPending ? "Saving..." : "Save leave policy"}
        </button>
      </div>
    </div>
  );
}
