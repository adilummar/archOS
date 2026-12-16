import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getProposalSettings, saveProposalSettings } from "@/services/proposal.service";

/** The firm's standard proposal texts: Admin changes them, Accounts reads them. */
export const GET = withModule("CRM", async (ctx) => NextResponse.json(await getProposalSettings(ctx)));
export const PUT = withModule("CRM", async (ctx, req) => NextResponse.json(await saveProposalSettings(ctx, await req.json())));
