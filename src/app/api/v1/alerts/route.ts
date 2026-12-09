import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getAlertCentre } from "@/services/alert.service";
import { requireFeature } from "@/services/feature.service";

/** The Alert Centre for the signed-in person (role-scoped; alerts are computed from live data). */
export const GET = withAuth(async (ctx) => {
  await requireFeature(ctx, "ALERTS");
  return NextResponse.json(await getAlertCentre(ctx));
});
