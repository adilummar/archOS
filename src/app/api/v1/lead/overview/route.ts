import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getLeadOverview } from "@/services/lead-overview.service";

export const dynamic = "force-dynamic";

/** Team Lead "My Desk": what is waiting on me, my own task numbers and my projects. Team Lead only (403 for every other role). */
export const GET = withAuth(async (ctx) => {
  return NextResponse.json(await getLeadOverview(ctx));
});
