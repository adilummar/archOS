import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as Svc from "@/services/meeting-action-item.service";
import { requireFeature } from "@/services/feature.service";

type P = { params: Promise<{ id: string }> };

export const PATCH = withAuth(async (ctx, req, context: P) => {
  await requireFeature(ctx, "MEETINGS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.updateActionItem(ctx, id, await req.json().catch(() => ({}))));
});

export const DELETE = withAuth(async (ctx, _req, context: P) => {
  await requireFeature(ctx, "MEETINGS");
  const { id } = await context.params;
  return NextResponse.json(await Svc.deleteActionItem(ctx, id));
});
