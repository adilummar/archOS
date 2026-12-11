import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { BillingService } from "@/services/billing.service";
import { requirePlatformActor } from "@/services/platform.service";

export async function POST(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await BillingService.createInvoice(actor, (await params).firmId, await req.json()) }, { status: 201 });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}
