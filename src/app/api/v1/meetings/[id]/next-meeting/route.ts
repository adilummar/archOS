import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { setNextMeeting } from "@/services/meeting-follow-up.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ id: string }> };

/** { date: "YYYY-MM-DD" | null, time?: "HH:MM", cancelExisting?: boolean }: creates, moves or unlinks the follow-up meeting. */
export const PUT = withAuth(async (ctx, req, context: P) => {
  await requireFeature(ctx, "MEETINGS");
  const { id } = await context.params;
  return NextResponse.json(await setNextMeeting(ctx, id, await req.json().catch(() => ({}))));
});
