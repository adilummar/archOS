/**
 * Share of a project's tracked time that one person accounts for, formatted for display (pure).
 * "—" when the person has no time or the project has none; "<1%" for a tiny but non-zero share; else a whole percent.
 */
export function formatTimeShare(seconds: number, totalSeconds: number): string {
  if (!(seconds > 0) || !(totalSeconds > 0)) return "—";
  const pct = (seconds / totalSeconds) * 100;
  if (pct < 1) return "<1%";
  return `${Math.min(100, Math.round(pct))}%`;
}

