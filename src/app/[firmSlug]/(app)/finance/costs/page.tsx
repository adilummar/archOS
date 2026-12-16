"use client";
/** The firm's costs by month (step 5). Admin and Accounts: see ../layout.tsx. */
import { useParams } from "next/navigation";
import { FirmCostsPage } from "@/components/expenses/FirmCostsPage";

export default function Page() {
  return <FirmCostsPage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
