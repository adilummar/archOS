import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { BillingService } from "@/services/billing.service";
import { requirePlatformActor, requirePlatformAuth } from "@/services/platform.service";

export async function GET() {
  try {
    await requirePlatformAuth();
    return NextResponse.json({ data: await BillingService.getSettings() });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}

export async function PUT(req: NextRequest) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await BillingService.saveSettings(actor, await req.json()) });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}
