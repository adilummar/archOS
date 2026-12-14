import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createCreditNote } from "@/services/receipt.service";

type Params = { params: Promise<{ invoiceId: string }> };
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await createCreditNote(ctx, (await params).invoiceId, await req.json()), { status: 201 }));
