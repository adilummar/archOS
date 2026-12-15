import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { setPaymentState } from "@/services/payment.service";

type Params = { params: Promise<{ projectId: string; paymentId: string }> };
/** Body: { action: "mark_paid", on, note } | { action: "unmark_paid", reason } | { action: "release_hold", reason }. Admin / Accounts (release: Admin). */
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => {
  const { projectId, paymentId } = await params;
  return NextResponse.json(await setPaymentState(ctx, projectId, paymentId, await req.json()));
});
