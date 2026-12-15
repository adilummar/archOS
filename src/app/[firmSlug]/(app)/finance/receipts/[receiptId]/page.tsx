"use client";
/** One receipt (module FINANCE: enforced by the API). Admin and Accounts: see finance/layout.tsx. */
import { useParams } from "next/navigation";
import { ReceiptPage } from "@/components/receipts/ReceiptPage";

export default function Page() {
  const { firmSlug, receiptId } = useParams<{ firmSlug: string; receiptId: string }>();
  return <ReceiptPage firmSlug={firmSlug} receiptId={receiptId} />;
}
