"use client";

/**
 * Visit type (or meeting type, kind="meeting") select with "+ Add typology" / "+ Add type". The two are separate firm lists. Anyone may add a type; while they type, similar existing types are offered first
 * ("Plinth checking" -> "Foundation & plinth check"), and an exact near-duplicate can only be picked, not added again.
 */
import React, { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { useCreateEventType, useEventTypes, type EventKind, type VisitType } from "@/hooks/useEvents";
import { similarTypes, typeKey } from "@/lib/site-visit-types";
import { ApiError } from "@/lib/api-client";
import { C, input } from "@/components/events/EventDialogs";

const linkBtn: React.CSSProperties = { background: "none", border: 0, padding: 0, color: C.green, fontSize: 12, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 };
const chip: React.CSSProperties = { padding: "4px 10px", borderRadius: 99, fontSize: 12, borderWidth: 1, borderStyle: "solid", borderColor: C.line, background: "transparent", color: C.text, cursor: "pointer" };

export function VisitTypePicker({ id, value, onChange, disabled, kind = "siteVisit" }: { id?: string; value: string; onChange: (id: string) => void; disabled?: boolean; kind?: EventKind }) {
  const firmId = useAuthStore((s) => s.firm?.id ?? "");
  const typesQ = useEventTypes(kind, firmId);
  const create = useCreateEventType(kind, firmId);
  const meeting = kind === "meeting";
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const types = typesQ.data ?? [];
  const current = types.find((t) => t.id === value);
  const similar = name.trim().length >= 3 ? similarTypes(name, types).slice(0, 3) : [];
  const exact = similar.find((t) => typeKey(t.name) === typeKey(name));

  const pick = (t: VisitType) => { onChange(t.id); setAdding(false); setName(""); setError(null); };
  const add = async () => {
    setError(null);
    try {
      pick(await create.mutateAsync(name.trim()));
    } catch (e) {
      const existing = e instanceof ApiError ? (e.data?.existing as VisitType | undefined) : undefined;
      if (existing && !existing.archived) pick(existing);
      else setError((e instanceof Error && e.message) || "Could not add the type");
    }
  };

  return (
    <div style={{ display: "grid", gap: 6 }}>
      <select id={id} style={input} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled || typesQ.isLoading}>
        <option value="">{typesQ.isLoading ? "Loading…" : meeting ? "— Choose a meeting type —" : "— Choose a visit type —"}</option>
        {current?.archived && <option value={current.id}>{current.name} (archived)</option>}
        {types.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      {!disabled && !adding && <button type="button" style={linkBtn} onClick={() => setAdding(true)} data-testid="add-typology"><Plus size={12} /> {meeting ? "Add type" : "Add typology"}</button>}
      {!disabled && adding && (
        <div style={{ display: "grid", gap: 8, padding: 10, border: `1px dashed ${C.line}`, borderRadius: 10 }} data-testid="typology-adder">
          <input style={input} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder={meeting ? "e.g. Structural coordination" : "e.g. Waterproofing check"} maxLength={80} aria-label={meeting ? "New meeting type" : "New visit type"} autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (exact) pick(exact); else if (name.trim()) void add(); } if (e.key === "Escape") { e.preventDefault(); setAdding(false); } }} />
          {similar.length > 0 && (
            <div style={{ fontSize: 12, color: C.muted, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }} data-testid="typology-suggestions">
              {exact ? "Already in the list:" : "Similar types:"}
              {similar.map((t) => <button key={t.id} type="button" style={{ ...chip, borderColor: t === exact ? C.green : C.line }} onClick={() => pick(t)}>Use “{t.name}”</button>)}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {!exact && (
              <button type="button" style={{ ...chip, color: C.green, borderColor: "rgba(111,220,149,0.45)", opacity: name.trim() ? 1 : 0.5 }} disabled={!name.trim() || create.isPending} onClick={add} data-testid="typology-add">
                {create.isPending ? <Loader2 size={12} className="animate-spin" /> : "+"} Add “{name.trim() || "…"}” to our list
              </button>
            )}
            <button type="button" style={chip} onClick={() => { setAdding(false); setName(""); setError(null); }}>Cancel</button>
          </div>
          {error && <div role="alert" style={{ fontSize: 12, color: C.red }}>{error}</div>}
        </div>
      )}
    </div>
  );
}
