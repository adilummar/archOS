import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { BillingService } from "@/services/billing.service";
import { requirePlatformAuth } from "@/services/platform.service";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    await requirePlatformAuth();
    return NextResponse.json({ data: await BillingService.getInvoice((await params).invoiceId) });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}
