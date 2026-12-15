import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { useAdvance } from "@/services/receipt.service";

type Params = { params: Promise<{ invoiceId: string }> };
export const POST = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await useAdvance(ctx, (await params).invoiceId)));
