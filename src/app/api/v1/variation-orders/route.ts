import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createVariationOrder, listVariationOrders } from "@/services/variation-order.service";

/** Extra work (step 6, module FINANCE). Admin and Accounts. POST { projectId } starts a draft. */
export const GET = withModule("FINANCE", async (ctx) => NextResponse.json(await listVariationOrders(ctx)));
export const POST = withModule("FINANCE", async (ctx, req) => NextResponse.json(await createVariationOrder(ctx, await req.json()), { status: 201 }));
