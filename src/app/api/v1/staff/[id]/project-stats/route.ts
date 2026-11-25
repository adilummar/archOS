import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as WorkTime from "@/services/work-time.service";
import { requireFeature } from "@/services/feature.service";

/**
 * Per-project numbers of one person for the Staff profile (tasks theirs / project, their time). Admin / Accounts: anyone;
 * Team Lead: only their own projects; Staff: only themselves. Scoping and tenant isolation live in the service.
 */
export const GET = withAuth(async (ctx, _req, context: any) => {
  await requireFeature(ctx, "STAFF");
  const { id } = await context.params;
  return NextResponse.json(await WorkTime.getStaffProjectStats(ctx, id));
});
