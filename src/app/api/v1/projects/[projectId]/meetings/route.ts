import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/meeting.service";
import { requireFeature } from "@/services/feature.service";

export const GET = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "MEETINGS");
  const { projectId } = await context.params;
  const status = new URL(req.url).searchParams.get("status") || undefined;
  return NextResponse.json(await Svc.listMeetings(ctx, { projectId, status }));
});

export const POST = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "MEETINGS");
  const { projectId } = await context.params;
  return NextResponse.json(await Svc.createMeeting(ctx, projectId, await req.json().catch(() => ({}))), { status: 201 });
});
