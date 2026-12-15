/**
 * Link safety for user-entered URLs (meeting links). Only absolute http:// and https:// URLs are accepted; javascript:, data:, file:,
 * vbscript:, mailto:, relative paths, scheme-less text and anything with whitespace or control characters are not. Used by the server
 * on write and by the UI before it renders an <a href>, so a value that does not pass is never turned into a clickable link.
 */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (!v || v.length > 1000) return false;
  // no whitespace / control characters anywhere (they can hide a different scheme or break out of the attribute)
  if (/[\u0000-\u0020\u007f-\u009f]/.test(v)) return false;
  // the scheme must be literally typed: URL() would otherwise accept "https:example.com" style forms and tolerate odd prefixes
  if (!/^https?:\/\//i.test(v)) return false;
  try {
    const u = new URL(v);
    return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
  } catch {
    return false;
  }
}
