import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/meeting.service";
import { requireFeature } from "@/services/feature.service";

/** Amend the notes of a HELD record. */
export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "MEETINGS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.amendMeetingNotes(ctx, id, await req.json().catch(() => ({}))));
});
