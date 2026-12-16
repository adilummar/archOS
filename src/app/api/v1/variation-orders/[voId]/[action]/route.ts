import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { httpError } from "@/services/event.service";
import { decideVariationOrder, sendVariationOrder, withdrawVariationOrder } from "@/services/variation-order.service";

type Params = { params: Promise<{ voId: string; action: string }> };
/** send, decide (body { outcome, decidedOn, how, note }) and withdraw (body { reason }): Admin and Accounts. */
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => {
  const { voId, action } = await params;
  if (action === "send") return NextResponse.json(await sendVariationOrder(ctx, voId));
  if (action === "decide") return NextResponse.json(await decideVariationOrder(ctx, voId, await req.json()));
  if (action === "withdraw") return NextResponse.json(await withdrawVariationOrder(ctx, voId, await req.json()));
  throw httpError("Not found", 404);
});
