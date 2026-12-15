import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getAlertRules, updateAlertRules } from "@/services/alert.service";
import { requireFeature } from "@/services/feature.service";

/** Everyone may read the firm's alert rules. */
export const GET = withAuth(async (ctx) => {
  await requireFeature(ctx, "ALERTS");
  return NextResponse.json(await getAlertRules(ctx));
});

/** Admin only: { rules: [{ key, enabled?, days?, threshold?, severity?, sentTo? }] }. */
export const PUT = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "ALERTS");
  return NextResponse.json(await updateAlertRules(ctx, await req.json().catch(() => ({}))));
});
