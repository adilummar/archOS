"use client";
/** One proposal (step 4). Admin and Accounts: see ../layout.tsx. */
import { useParams } from "next/navigation";
import { ProposalPage } from "@/components/proposals/ProposalPage";

export default function Page() {
  const { firmSlug, proposalId } = useParams<{ firmSlug: string; proposalId: string }>();
  return <ProposalPage firmSlug={firmSlug} proposalId={proposalId} />;
}
