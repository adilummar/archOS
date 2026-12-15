import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { BillingService } from "@/services/billing.service";
import { requirePlatformActor, requirePlatformAuth } from "@/services/platform.service";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    await requirePlatformAuth();
    return NextResponse.json({ data: await BillingService.getFirmBilling((await params).firmId) });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await BillingService.changeSubscription(actor, (await params).firmId, await req.json()) });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}
