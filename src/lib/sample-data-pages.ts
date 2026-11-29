/**
 * Firm-portal pages whose figures come from the local Zustand mock stores (no database model exists yet). They stay feature-flag gated
 * (off for every firm by default); when a platform admin enables one, a permanent "Sample data" banner makes clear the numbers are not real.
 * Pure (no React): unit-tested by test_sample_data_pages.ts.
 */
export const SAMPLE_DATA_SEGMENTS = ["finance", "crm", "rfi", "variation-orders", "change-requests"] as const;

/** The route segment (last path part) of a firm-portal pathname, ignoring a trailing slash and any query string. */
export function lastSegment(pathname: string): string {
  return (pathname.split("?")[0].split("/").filter(Boolean).pop() ?? "").toLowerCase();
}

/** True when the page shows sample (non-database) figures and must carry the banner. */
export function isSampleDataPage(pathname: string): boolean {
  return (SAMPLE_DATA_SEGMENTS as readonly string[]).includes(lastSegment(pathname));
}
