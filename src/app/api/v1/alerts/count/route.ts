import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getUnreadAlertCount } from "@/services/alert.service";
import { requireFeature } from "@/services/feature.service";

/** Header bell: unread alerts addressed to me. */
export const GET = withAuth(async (ctx) => {
  await requireFeature(ctx, "ALERTS");
  return NextResponse.json(await getUnreadAlertCount(ctx));
});
