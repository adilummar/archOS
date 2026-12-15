import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getProjectPayments, saveProjectPayments } from "@/services/payment.service";

type Params = { params: Promise<{ projectId: string }> };
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getProjectPayments(ctx, (await params).projectId)));
export const PUT = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await saveProjectPayments(ctx, (await params).projectId, await req.json())));
