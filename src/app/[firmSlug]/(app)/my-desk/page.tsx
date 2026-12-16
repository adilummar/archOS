import { redirect } from "next/navigation";
import { meHrefFromMyDesk } from "@/lib/me-tabs";

/**
 * My Desk became the "Me" page (docs/ME_TAB_PLAN.md, owner 2026-12-15): one personal page for Team Leads and Staff.
 * Old links and bookmarks land on the matching Me tab (?tab=overview → Today, tasks → My Work, the rest by name).
 */
export default async function MyDeskRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ firmSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { firmSlug } = await params;
  const sp = await searchParams;
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") search.set(k, v);
    else if (Array.isArray(v)) v.forEach((x) => search.append(k, x));
  }
  redirect(meHrefFromMyDesk(firmSlug, search.toString()));
}
