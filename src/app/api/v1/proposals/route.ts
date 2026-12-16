import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createProposal, listProposals } from "@/services/proposal.service";

/** Proposals (step 4, module CRM). Admin and Accounts only (the service refuses everybody else). */
export const GET = withModule("CRM", async (ctx) => NextResponse.json(await listProposals(ctx)));
/** Body { leadId }: a new draft for a lead without proposals. */
export const POST = withModule("CRM", async (ctx, req) => NextResponse.json(await createProposal(ctx, await req.json()), { status: 201 }));
