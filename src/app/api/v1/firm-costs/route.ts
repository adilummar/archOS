import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { addFirmCost, getFirmMonth } from "@/services/expense.service";

/** The firm's month (?month=YYYY-MM): fixed costs and what came in and went out. Admin and Accounts. */
export const GET = withModule("FINANCE", async (ctx, req) => NextResponse.json(await getFirmMonth(ctx, new URL(req.url).searchParams.get("month"))));
export const POST = withModule("FINANCE", async (ctx, req) => NextResponse.json(await addFirmCost(ctx, await req.json()), { status: 201 }));
