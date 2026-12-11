import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteDraft, getInvoice, saveDraft } from "@/services/invoice.service";

type Params = { params: Promise<{ invoiceId: string }> };
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getInvoice(ctx, (await params).invoiceId)));
export const PUT = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await saveDraft(ctx, (await params).invoiceId, await req.json())));
export const DELETE = withModule("FINANCE", async (ctx, _req, { params }: Params) => {
  await deleteDraft(ctx, (await params).invoiceId);
  return NextResponse.json({ ok: true });
});
