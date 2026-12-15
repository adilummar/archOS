/** A project with an area but no brief stores only the hidden meta line; this keeps that line off every screen. */
export function briefWhenNoClean(raw: string | null | undefined): string | null | undefined {
  return raw && /<!--\s*meta:/.test(raw) ? "" : raw;
}
