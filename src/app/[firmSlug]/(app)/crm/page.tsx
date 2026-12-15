"use client";
/** Leads (module CRM: enforced by the app layout and the API). */
import { useParams } from "next/navigation";
import { LeadsPage } from "@/components/crm/LeadsPage";

export default function Page() {
  return <LeadsPage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
