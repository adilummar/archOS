import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteLead, getLead, updateLead } from "@/services/lead.service";

type Params = { params: Promise<{ leadId: string }> };
export const GET = withModule("CRM", async (ctx, _req, { params }: Params) => NextResponse.json(await getLead(ctx, (await params).leadId)));
export const PATCH = withModule("CRM", async (ctx, req, { params }: Params) => NextResponse.json(await updateLead(ctx, (await params).leadId, await req.json())));
export const DELETE = withModule("CRM", async (ctx, _req, { params }: Params) => {
  await deleteLead(ctx, (await params).leadId);
  return NextResponse.json({ ok: true });
});
