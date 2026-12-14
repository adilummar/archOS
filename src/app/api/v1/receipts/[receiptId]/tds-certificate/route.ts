import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { setTdsCertificate } from "@/services/receipt.service";

type Params = { params: Promise<{ receiptId: string }> };
export const PUT = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await setTdsCertificate(ctx, (await params).receiptId, await req.json())));
