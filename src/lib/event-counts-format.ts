/**
 * Display of meeting / site visit counts (pure). Held and scheduled are always shown separately, held first; cancelled are never part of
 * the text, and overdue records are already inside `scheduled` (a scheduled record whose time has passed is still scheduled).
 * null / undefined = the feature is off for the firm (or nothing was loaded): callers show nothing.
 */
export interface HeldScheduled { held: number; scheduled: number }

export function formatHeldScheduled(c: HeldScheduled | null | undefined): string | null {
  if (!c) return null;
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return `${n(c.held)} held · ${n(c.scheduled)} scheduled`;
}

/** Tooltip detail: adds the overdue part of `scheduled` and the cancelled count (shown for information only, never counted). */
export function describeCounts(c: { held: number; scheduled: number; overdue?: number; cancelled?: number } | null | undefined): string | null {
  const base = formatHeldScheduled(c);
  if (!base || !c) return null;
  const extra: string[] = [];
  if ((c.overdue ?? 0) > 0) extra.push(`${c.overdue} of the scheduled are overdue`);
  if ((c.cancelled ?? 0) > 0) extra.push(`${c.cancelled} cancelled (not counted)`);
  return extra.length ? `${base} (${extra.join(", ")})` : base;
}
