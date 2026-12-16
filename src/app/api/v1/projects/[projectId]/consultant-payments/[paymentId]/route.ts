import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteConsultantPayment } from "@/services/expense.service";

type Params = { params: Promise<{ projectId: string; paymentId: string }> };
export const DELETE = withModule("FINANCE", async (ctx, _req, { params }: Params) => {
  const { projectId, paymentId } = await params;
  return NextResponse.json(await deleteConsultantPayment(ctx, projectId, paymentId));
});
