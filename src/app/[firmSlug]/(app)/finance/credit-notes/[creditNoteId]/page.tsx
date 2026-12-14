"use client";
/** One credit note (module FINANCE: enforced by the API). Admin and Accounts: see finance/layout.tsx. */
import { useParams } from "next/navigation";
import { CreditNotePage } from "@/components/receipts/CreditNotePage";

export default function Page() {
  const { firmSlug, creditNoteId } = useParams<{ firmSlug: string; creditNoteId: string }>();
  return <CreditNotePage firmSlug={firmSlug} creditNoteId={creditNoteId} />;
}
