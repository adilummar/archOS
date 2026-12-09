import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { setAlertState } from "@/services/alert.service";
import { requireFeature } from "@/services/feature.service";

/** { action: read | unread | snooze | unsnooze, keys: [...] } or { action: read_all, area? }. Own state only. */
export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "ALERTS");
  return NextResponse.json(await setAlertState(ctx, await req.json().catch(() => ({}))));
});
