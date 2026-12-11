"use client";
/** Client directory (module CRM: enforced by the app layout and the API). */
import { useParams } from "next/navigation";
import { ClientsPage } from "@/components/crm/ClientsPage";

export default function Page() {
  return <ClientsPage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
