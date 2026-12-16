import { notFound } from "next/navigation";
import { isReservedSlug } from "@/lib/platform-firm-input";

/**
 * Every well-formed firm address shows the same sign-in page, whether or not such a firm exists, so the page cannot be used to
 * check which firms use Arch OS (audit SEC-05). Sign-in there fails with the usual "Invalid email or password" unless the account
 * belongs to that firm (SEC-06). Names the app itself uses, and malformed addresses, still answer 404.
 */
export default async function FirmLoginLayout({ children, params }: { children: React.ReactNode; params: Promise<{ firmSlug: string }> }) {
  const { firmSlug } = await params;
  if (isReservedSlug(firmSlug) || !/^[a-z0-9-]{1,60}$/.test(firmSlug)) notFound();
  return children;
}
