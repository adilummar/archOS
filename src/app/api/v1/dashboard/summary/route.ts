import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getDashboardSummary } from "@/services/dashboard.service";

/** Every dashboard number for the caller's role (Admin / Accounts: firm; Team Lead: their scope; Staff: own). One round trip, no client-side recomputation. */
export const GET = withAuth(async (ctx) => {
  return NextResponse.json(await getDashboardSummary(ctx));
});
