import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { BillingService } from "@/services/billing.service";
import { requirePlatformActor } from "@/services/platform.service";

export async function POST(req: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await BillingService.cancelInvoice(actor, (await params).invoiceId, (await req.json())?.reason) });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}
