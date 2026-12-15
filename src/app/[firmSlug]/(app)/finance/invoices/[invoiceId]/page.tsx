"use client";
/** One invoice (module FINANCE: enforced by the API). Admin and Accounts: see finance/layout.tsx. */
import { useParams } from "next/navigation";
import { InvoicePage } from "@/components/invoices/InvoicePage";

export default function Page() {
  const { firmSlug, invoiceId } = useParams<{ firmSlug: string; invoiceId: string }>();
  return <InvoicePage firmSlug={firmSlug} invoiceId={invoiceId} />;
}
