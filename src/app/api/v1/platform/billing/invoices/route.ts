import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { BillingService } from "@/services/billing.service";
import { requirePlatformAuth } from "@/services/platform.service";

export async function GET(req: NextRequest) {
  try {
    await requirePlatformAuth();
    const q = req.nextUrl.searchParams;
    return NextResponse.json({ data: await BillingService.listInvoices({ status: q.get("status"), cursor: q.get("cursor") }) });
  } catch (err) {
    return platformErrorResponse(err, "billing");
  }
}
