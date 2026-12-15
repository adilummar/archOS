import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { setLeadStage } from "@/services/lead.service";

export const POST = withModule("CRM", async (ctx, req, { params }: { params: Promise<{ leadId: string }> }) =>
  NextResponse.json(await setLeadStage(ctx, (await params).leadId, await req.json())));
