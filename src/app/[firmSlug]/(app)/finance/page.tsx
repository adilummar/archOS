"use client";
/** Finance (module FINANCE: enforced by the app layout and the API). Admin and Accounts: see layout.tsx. */
import { useParams } from "next/navigation";
import { FinancePage } from "@/components/payments/FinancePage";

export default function Page() {
  return <FinancePage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
