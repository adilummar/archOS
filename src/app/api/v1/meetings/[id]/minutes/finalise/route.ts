import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/meeting-minutes.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ id: string }> };

export const POST = withAuth(async (ctx, _req, context: P) => {
  await requireFeature(ctx, "MEETINGS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.finaliseMinutes(ctx, id));
});
