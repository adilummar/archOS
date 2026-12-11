import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createDraft, listInvoices } from "@/services/invoice.service";

export const GET = withModule("FINANCE", async (ctx, req: Request) => NextResponse.json(await listInvoices(ctx, { projectId: new URL(req.url).searchParams.get("projectId") })));
export const POST = withModule("FINANCE", async (ctx, req) => NextResponse.json(await createDraft(ctx, await req.json()), { status: 201 }));
