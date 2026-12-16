"use client";
/** One extra work (step 6). Admin and Accounts: see ../layout.tsx. */
import { useParams } from "next/navigation";
import { VoPage } from "@/components/variation-orders/VoPage";

export default function Page() {
  const { firmSlug, voId } = useParams<{ firmSlug: string; voId: string }>();
  return <VoPage firmSlug={firmSlug} voId={voId} />;
}
