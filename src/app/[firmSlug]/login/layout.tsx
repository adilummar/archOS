import { notFound } from "next/navigation";
import { platformPrisma } from "@/lib/platform-db";
import { isReservedSlug } from "@/lib/platform-firm-input";

/** A sign-in page belongs to a real firm. Any other made-up address answers a proper 404 instead of showing a sign-in form. */
export default async function FirmLoginLayout({ children, params }: { children: React.ReactNode; params: Promise<{ firmSlug: string }> }) {
  const { firmSlug } = await params;
  const firm = isReservedSlug(firmSlug) || !/^[a-z0-9-]{1,60}$/.test(firmSlug)
    ? null
    : await platformPrisma.firm.findUnique({ where: { slug: firmSlug }, select: { id: true } });
  if (!firm) notFound();
  return children;
}
