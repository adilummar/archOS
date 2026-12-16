import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getProjectCosts } from "@/services/expense.service";

type Params = { params: Promise<{ projectId: string }> };
/** A project's expenses and consultant payments (Admin and Accounts); staff cost and profit for the Admin only. */
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getProjectCosts(ctx, (await params).projectId)));
