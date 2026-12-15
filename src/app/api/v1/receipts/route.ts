import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createReceipt, listReceipts } from "@/services/receipt.service";

export const GET = withModule("FINANCE", async (ctx, req: Request) => NextResponse.json(await listReceipts(ctx, { projectId: new URL(req.url).searchParams.get("projectId") })));
export const POST = withModule("FINANCE", async (ctx, req) => NextResponse.json(await createReceipt(ctx, await req.json()), { status: 201 }));
