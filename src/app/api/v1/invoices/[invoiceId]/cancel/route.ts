import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { cancelInvoice } from "@/services/invoice.service";

type Params = { params: Promise<{ invoiceId: string }> };
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await cancelInvoice(ctx, (await params).invoiceId, await req.json())));
