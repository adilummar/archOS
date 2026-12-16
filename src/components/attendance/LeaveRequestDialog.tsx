"use client";

/**
 * Request leave: the firm's active leave types, a half-day tick on a one-day request, and a live line with the days the
 * request takes and what is left after it (POST /api/v1/leave/preview, the same rules the server applies on submit).
 */
import React, { useEffect, useState } from "react";
import { format } from "date-fns";
import { X } from "lucide-react";
import { toast } from "@/lib/store/toast.store";
import { useLeaveMutations } from "@/hooks/useLeave";
import { fmtDays, previewLeaveRequest, useLeavePolicy, type LeavePreviewDto } from "@/hooks/useLeavePolicy";

const field: React.CSSProperties = {
  width: "100%", padding: "10px 14px", borderRadius: 8, border: "1px solid #2B2B2B", background: "#0D0D0D", color: "#FFFFFF",
  fontSize: 13, fontFamily: "var(--font-sans)", boxSizing: "border-box",
};
const fieldLabel: React.CSSProperties = { display: "block", fontSize: 11, fontWeight: 500, marginBottom: 6, color: "#CFCAC4" };

export function LeaveRequestDialog({ firmId, open, onClose }: { firmId: string; open: boolean; onClose: () => void }) {
  const { data: policy } = useLeavePolicy(firmId);
  const { createLeave } = useLeaveMutations(firmId);
  const today = format(new Date(), "yyyy-MM-dd");
  const [form, setForm] = useState({ type: "annual", startDate: today, endDate: today, reason: "", halfDay: "" as "" | "first" | "second" });
  const [preview, setPreview] = useState<LeavePreviewDto | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [answeredFor, setAnsweredFor] = useState("");

  const types = (policy?.types ?? []).filter((t) => t.active);
  // the chosen type, kept valid when the policy loads (e.g. a firm that switched Annual off)
  const typeCode = types.length && !types.some((t) => t.code === form.type) ? types[0].code : form.type;
  const oneDay = form.startDate && form.startDate === form.endDate;
  const halfDay = oneDay && policy?.allowHalfDayLeave ? form.halfDay : "";
  const datesOk = !!form.startDate && !!form.endDate && form.endDate >= form.startDate;
  const query = datesOk && open ? `${typeCode}|${form.startDate}|${form.endDate}|${halfDay}` : "";

  // live check, debounced; an answer for an older query is never shown
  useEffect(() => {
    if (!query) return;
    let live = true;
    const t = setTimeout(() => {
      previewLeaveRequest({ type: typeCode, startDate: form.startDate, endDate: form.endDate, halfDay: halfDay || null })
        .then((p) => { if (live) { setPreview(p); setPreviewError(""); setAnsweredFor(query); } })
        .catch((e: unknown) => { if (live) { setPreview(null); setPreviewError(e instanceof Error ? e.message : ""); setAnsweredFor(query); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [query, typeCode, form.startDate, form.endDate, halfDay]);
  const current = query !== "" && answeredFor === query;
  const shownPreview = current ? preview : null;
  const shownError = !datesOk && form.startDate && form.endDate ? "End date must be on or after start date" : current ? previewError : "";

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await createLeave.mutateAsync({
        type: typeCode, startDate: form.startDate, endDate: form.endDate, reason: form.reason, halfDay: halfDay || null,
      });
      if (created?.overBalance) toast("Leave requested. It is more than you have left, so your approver will see a warning", "warning");
      else toast("Leave request submitted", "success");
      setForm({ type: form.type, startDate: today, endDate: today, reason: "", halfDay: "" });
      onClose();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Failed to submit leave request", "error");
    }
  };

  const preview_ = shownPreview;
  const part = preview_?.parts.find((p) => p.over) ?? preview_?.parts[preview_.parts.length - 1];

  return (
    <div className="m-dialog" role="dialog" aria-modal="true" aria-label="Request leave"
      style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(4px)", padding: 20 }}>
      <div style={{ background: "#161616", border: "1px solid #2B2B2B", borderRadius: 12, padding: "24px 28px", width: "100%", maxWidth: 440, boxShadow: "0 20px 40px rgba(0,0,0,0.6)", color: "#FFFFFF" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500, color: "#FFFFFF" }}>Request Leave</h2>
          <button type="button" onClick={onClose} className="ib" aria-label="Close" style={{ width: 32, height: 32, minWidth: 32, minHeight: 32 }}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label style={fieldLabel} htmlFor="leave-type">Leave Type *</label>
            <select id="leave-type" value={typeCode} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} style={field}>
              {types.length === 0 && <option value="annual">Annual</option>}
              {types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </select>
          </div>

          <div className="m-stack" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label style={fieldLabel} htmlFor="leave-start">Start Date *</label>
              <input id="leave-start" type="date" required value={form.startDate}
                onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate }))} style={field} />
            </div>
            <div>
              <label style={fieldLabel} htmlFor="leave-end">End Date *</label>
              <input id="leave-end" type="date" required value={form.endDate} min={form.startDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} style={field} />
            </div>
          </div>

          {oneDay && policy?.allowHalfDayLeave && (
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", fontSize: 13, color: "#CFCAC4" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", minHeight: 32 }}>
                <input type="checkbox" checked={!!form.halfDay} onChange={(e) => setForm((f) => ({ ...f, halfDay: e.target.checked ? "first" : "" }))} />
                Half day
              </label>
              {form.halfDay && (["first", "second"] as const).map((h) => (
                <label key={h} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", minHeight: 32 }}>
                  <input type="radio" name="half" checked={form.halfDay === h} onChange={() => setForm((f) => ({ ...f, halfDay: h }))} />
                  {h === "first" ? "First half" : "Second half"}
                </label>
              ))}
            </div>
          )}

          <div aria-live="polite" data-testid="leave-preview"
            style={{ fontSize: 12, padding: "10px 12px", borderRadius: 8, background: preview_?.over ? "rgba(255, 107, 94, 0.12)" : "rgba(255,255,255,0.04)", border: `1px solid ${preview_?.over ? "rgba(255, 107, 94, 0.35)" : "rgba(255,255,255,0.06)"}`, color: preview_?.over ? "#FF9A8F" : "#CFCAC4", minHeight: 18 }}>
            {shownError ? (
              <span style={{ color: "#FF9A8F" }}>{shownError}</span>
            ) : !preview_ ? (
              "Checking…"
            ) : (
              <>
                Takes <strong style={{ color: "#FFFFFF" }}>{fmtDays(preview_.days)} working day{preview_.days === 1 ? "" : "s"}</strong>
                {part?.limited
                  ? <> · {fmtDays(part.leftAfter)} {part.typeName} day{part.leftAfter === 1 ? "" : "s"} left after this{preview_.parts.length > 1 ? ` (${part.yearLabel})` : ""} (pending requests included)</>
                  : <> · {part?.typeName ?? "this type"} has no yearly limit</>}
                {preview_.over && (
                  <div style={{ marginTop: 4 }}>
                    {preview_.blocked ? "More than you have left: your firm does not allow this." : "More than you have left: you can still ask, your approver will see a warning."}
                  </div>
                )}
              </>
            )}
          </div>

          <div>
            <label style={fieldLabel} htmlFor="leave-reason">Reason (Optional)</label>
            <textarea id="leave-reason" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="e.g. Family vacation or medical appointment" rows={3} style={field} />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 10 }}>
            <button type="button" onClick={onClose} className="b" style={{ minHeight: 44, padding: "0 20px", background: "transparent", border: "1px solid #2B2B2B", color: "#CFCAC4" }}>
              Cancel
            </button>
            <button type="submit" disabled={createLeave.isPending || !!preview_?.blocked || !!shownError} className="b"
              style={{ minHeight: 44, padding: "0 22px", background: "#2F7556", color: "#FFFFFF", fontWeight: 600, opacity: createLeave.isPending || preview_?.blocked || shownError ? 0.6 : 1 }}>
              {createLeave.isPending ? "Submitting..." : "Submit Leave Request"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
