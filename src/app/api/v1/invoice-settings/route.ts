import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getInvoiceSettings, saveInvoiceSettings } from "@/services/invoice.service";

export const GET = withModule("FINANCE", async (ctx) => NextResponse.json(await getInvoiceSettings(ctx)));
export const PUT = withModule("FINANCE", async (ctx, req) => NextResponse.json(await saveInvoiceSettings(ctx, await req.json())));
