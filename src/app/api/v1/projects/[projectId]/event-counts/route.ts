import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getEventCounts } from "@/services/event.service";

/** Held / scheduled / overdue / cancelled counts (a kind whose feature is off is null). Allowed for Accounts (counts only). */
export const GET = withAuth(async (ctx, _req, context: any) => {
  const { projectId } = await context.params;
  return NextResponse.json(await getEventCounts(ctx, projectId));
});
