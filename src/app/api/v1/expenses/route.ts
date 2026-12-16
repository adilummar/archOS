import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createExpense, listExpenses } from "@/services/expense.service";

/** Expenses (step 5, module FINANCE). Everybody: their own. Admin and Accounts: all, to approve and to pay back. */
export const GET = withModule("FINANCE", async (ctx) => NextResponse.json(await listExpenses(ctx)));
export const POST = withModule("FINANCE", async (ctx, req) => NextResponse.json(await createExpense(ctx, await req.json()), { status: 201 }));
