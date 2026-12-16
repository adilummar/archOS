"use client";
/** Extra work (variation orders, step 6, module FINANCE: enforced by the app layout and the API). Admin and Accounts: see layout.tsx. */
import { useParams } from "next/navigation";
import { VoListPage } from "@/components/variation-orders/VoListPage";

export default function Page() {
  return <VoListPage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
