import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteProposal, getProposal, updateProposal } from "@/services/proposal.service";

type Params = { params: Promise<{ proposalId: string }> };
export const GET = withModule("CRM", async (ctx, _req, { params }: Params) => NextResponse.json(await getProposal(ctx, (await params).proposalId)));
/** Saves a draft. */
export const PUT = withModule("CRM", async (ctx, req, { params }: Params) => NextResponse.json(await updateProposal(ctx, (await params).proposalId, await req.json())));
/** Deletes a draft. */
export const DELETE = withModule("CRM", async (ctx, _req, { params }: Params) => {
  await deleteProposal(ctx, (await params).proposalId);
  return NextResponse.json({ ok: true });
});
