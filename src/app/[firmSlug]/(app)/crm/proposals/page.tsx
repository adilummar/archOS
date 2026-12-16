"use client";
/** Every proposal of the firm (step 4). Admin and Accounts: see layout.tsx. */
import { useParams } from "next/navigation";
import { ProposalsPage } from "@/components/proposals/ProposalsPage";

export default function Page() {
  return <ProposalsPage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
