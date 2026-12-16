/**
 * Tabs of the "Me" page (src/app/[firmSlug]/(app)/me/page.tsx) and how old links map onto them. Pure, so the /my-desk redirect
 * and the page agree, and it can be unit-tested.
 */
export const ME_TAB_IDS = ["today", "work", "attendance", "leave", "projects", "team", "schedule"] as const;
export type MeTabId = (typeof ME_TAB_IDS)[number];

/** Old My Desk ?tab= values → Me tabs. Anything unknown lands on Today. */
const FROM_MY_DESK: Record<string, MeTabId> = { overview: "today", tasks: "work", projects: "projects", team: "team", schedule: "schedule" };

/** The /me address an old /my-desk link should open (keeps every other query parameter). */
export function meHrefFromMyDesk(firmSlug: string, search: string): string {
  const p = new URLSearchParams(search);
  const old = p.get("tab");
  p.delete("tab");
  const tab = old ? FROM_MY_DESK[old] : undefined;
  if (tab && tab !== "today") p.set("tab", tab);
  const qs = p.toString();
  return `/${firmSlug}/me${qs ? `?${qs}` : ""}`;
}
