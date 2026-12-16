import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteExpense, updateExpense } from "@/services/expense.service";

type Params = { params: Promise<{ expenseId: string }> };
/** The person's own expense while it is not approved. */
export const PUT = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await updateExpense(ctx, (await params).expenseId, await req.json())));
export const DELETE = withModule("FINANCE", async (ctx, _req, { params }: Params) => {
  await deleteExpense(ctx, (await params).expenseId);
  return NextResponse.json({ ok: true });
});
