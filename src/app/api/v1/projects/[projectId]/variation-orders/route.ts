import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getProjectVariationOrders } from "@/services/variation-order.service";

type Params = { params: Promise<{ projectId: string }> };
/** Admin and Accounts: every extra work of the project. Its Team Lead and team: approved ones without the fee. */
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getProjectVariationOrders(ctx, (await params).projectId)));
