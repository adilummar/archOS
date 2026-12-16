import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteFirmCost } from "@/services/expense.service";

type Params = { params: Promise<{ costId: string }> };
export const DELETE = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await deleteFirmCost(ctx, (await params).costId)));
