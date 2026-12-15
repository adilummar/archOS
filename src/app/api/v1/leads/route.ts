import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createLead, listLeads } from "@/services/lead.service";

export const GET = withModule("CRM", async (ctx) => NextResponse.json(await listLeads(ctx)));
export const POST = withModule("CRM", async (ctx, req) => NextResponse.json(await createLead(ctx, await req.json()), { status: 201 }));
