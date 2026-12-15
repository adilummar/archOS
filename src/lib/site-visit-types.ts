/**
 * Site visit types: the duplicate key and the "did you mean" matcher, shared by the server and the type picker.
 * typeKey MUST match the SQL function fn_site_visit_type_key (migration 20261210_site_visit_details): lower-case letters and
 * digits only, a trailing "ing" dropped from each word, then a trailing "s" from words of 3+ letters ("Plinth checking" ->
 * "plinthcheck", "plinth-check" -> "plinthcheck").
 */
export const DEFAULT_VISIT_TYPES = [
  "Site marking & layout", "Excavation inspection", "Footing check", "Foundation & plinth check", "Column check",
  "Slab & shuttering check", "Brickwork check", "Plastering check", "Finishing check", "Final handover",
];

export function typeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean)
    .map((w) => w.replace(/ing$/, "")).map((w) => (w.length >= 3 ? w.replace(/s$/, "") : w)).join("");
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Existing types that look like `name`: same key, one key containing the other, or at most 2 letters apart. Best first. */
export function similarTypes<T extends { name: string }>(name: string, types: T[]): T[] {
  const k = typeKey(name);
  if (k.length < 3) return [];
  return types
    .map((t) => { const tk = typeKey(t.name); const d = tk === k ? 0 : tk.includes(k) || k.includes(tk) ? 1 : editDistance(k, tk) <= 2 ? 2 : 99; return { t, d }; })
    .filter((x) => x.d < 99)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.t);
}
