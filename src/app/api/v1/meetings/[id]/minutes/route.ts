import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/meeting-minutes.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ id: string }> };

/** Save the minutes draft, or amend final minutes (organiser / Admin, kept in the history). */
export const PATCH = withAuth(async (ctx, req, context: P) => {
  await requireFeature(ctx, "MEETINGS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.saveMinutes(ctx, id, await req.json().catch(() => ({}))));
});
