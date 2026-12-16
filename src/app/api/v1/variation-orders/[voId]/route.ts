import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteVariationOrder, getVariationOrder, updateVariationOrder } from "@/services/variation-order.service";

type Params = { params: Promise<{ voId: string }> };
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getVariationOrder(ctx, (await params).voId)));
/** A draft only. */
export const PUT = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await updateVariationOrder(ctx, (await params).voId, await req.json())));
export const DELETE = withModule("FINANCE", async (ctx, _req, { params }: Params) => {
  await deleteVariationOrder(ctx, (await params).voId);
  return NextResponse.json({ ok: true });
});
