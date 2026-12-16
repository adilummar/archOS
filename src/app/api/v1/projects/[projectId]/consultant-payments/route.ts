import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { addConsultantPayment } from "@/services/expense.service";

type Params = { params: Promise<{ projectId: string }> };
export const POST = withModule("FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await addConsultantPayment(ctx, (await params).projectId, await req.json()), { status: 201 }));
