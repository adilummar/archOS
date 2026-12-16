"use client";
/** A client's statement (module FINANCE: enforced by the API). Admin and Accounts: see finance/layout.tsx. */
import { Suspense } from "react";
import { useParams } from "next/navigation";
import { StatementPage } from "@/components/collections/StatementPage";

export default function Page() {
  const { firmSlug } = useParams<{ firmSlug: string }>();
  return <Suspense fallback={null}><StatementPage firmSlug={firmSlug} /></Suspense>;
}
