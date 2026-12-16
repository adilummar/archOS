import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { httpError } from "@/services/event.service";
import { payBackExpense, reviewExpense } from "@/services/expense.service";

type Params = { params: Promise<{ expenseId: string; action: string }> };
/** review (body { approve, reason }) and pay-back (body { paidBackOn, note }): Admin and Accounts. */
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => {
  const { expenseId, action } = await params;
  if (action === "review") return NextResponse.json(await reviewExpense(ctx, expenseId, await req.json()));
  if (action === "pay-back") return NextResponse.json(await payBackExpense(ctx, expenseId, await req.json()));
  throw httpError("Not found", 404);
});
