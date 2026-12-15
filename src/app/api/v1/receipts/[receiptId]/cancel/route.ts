import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { cancelReceipt } from "@/services/receipt.service";

type Params = { params: Promise<{ receiptId: string }> };
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await cancelReceipt(ctx, (await params).receiptId, await req.json())));
