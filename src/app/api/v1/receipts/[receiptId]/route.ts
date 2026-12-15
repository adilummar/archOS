import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getReceipt } from "@/services/receipt.service";

type Params = { params: Promise<{ receiptId: string }> };
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getReceipt(ctx, (await params).receiptId)));
