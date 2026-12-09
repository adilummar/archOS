import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { updateVisitType } from "@/services/sitevisit-type.service";
import { requireFeature } from "@/services/feature.service";

/** Admin: rename ({ name }) or archive / restore ({ archived }). */
export const PATCH = withAuth(async (ctx, req, context: { params: Promise<{ id: string }> }) => {
  await requireFeature(ctx, "SITE_REPORTS");
  const { id } = await context.params;
  try {
    return NextResponse.json(await updateVisitType(ctx, id, await req.json().catch(() => ({}))));
  } catch (e: unknown) {
    const err = e as { code?: string; existing?: unknown; message?: string };
    if (err?.code === "DUPLICATE") return NextResponse.json({ error: err.message, code: "DUPLICATE", existing: err.existing }, { status: 409 });
    throw e;
  }
});
