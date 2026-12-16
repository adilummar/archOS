import { meHrefFromMyDesk } from "./me-tabs";

/**
 * Pages that were retired but whose old links still work (PORT-03). The middleware sends them on before the app frame renders,
 * so nobody sees an old heading and an empty page for a moment. The pages themselves still redirect too, as a fallback.
 */
export function retiredPathRedirect(pathname: string, search: string): string | null {
  const m = pathname.match(/^\/([^/]+)\/(time|workspace|my-desk)\/?$/);
  if (!m) return null;
  const [, firmSlug, page] = m;
  if (page === "time") return `/${firmSlug}/attendance`;
  if (page === "workspace") return `/${firmSlug}/dashboard`;
  return meHrefFromMyDesk(firmSlug, search.replace(/^\?/, ""));
}
