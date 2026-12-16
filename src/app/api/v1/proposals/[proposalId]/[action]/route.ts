import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { httpError } from "@/services/event.service";
import { acceptProposal, reviseProposal, sendProposal } from "@/services/proposal.service";

type Params = { params: Promise<{ proposalId: string; action: string }> };
/** send (mark a draft as sent), revise (make the next revision), accept (body { acceptedOn, how, note }). */
export const POST = withModule("CRM", async (ctx, req, { params }: Params) => {
  const { proposalId, action } = await params;
  if (action === "send") return NextResponse.json(await sendProposal(ctx, proposalId));
  if (action === "revise") return NextResponse.json(await reviseProposal(ctx, proposalId), { status: 201 });
  if (action === "accept") return NextResponse.json(await acceptProposal(ctx, proposalId, await req.json()));
  throw httpError("Not found", 404);
});
