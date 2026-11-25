import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as SettingsService from "@/services/settings.service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx) => {
  const settings = await SettingsService.getFirmSettings(ctx);
  return NextResponse.json(settings);
});

export const PATCH = withAuth(async (ctx, req) => {
  const body = await req.json();
  const updated = await SettingsService.updateFirmSettings(ctx, body);
  return NextResponse.json(updated);
});
