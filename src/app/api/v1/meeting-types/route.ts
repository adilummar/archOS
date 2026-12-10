import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { createMeetingType, listMeetingTypes } from "@/services/meeting-type.service";
import { requireFeature } from "@/services/feature.service";

/** The firm's own meeting types (archived ones with ?all=1). */
export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "MEETINGS");
  return NextResponse.json(await listMeetingTypes(ctx, { includeArchived: new URL(req.url).searchParams.get("all") === "1" }));
});

/** Add a type. A near-duplicate name is 409 { code: "DUPLICATE", existing } so the picker can offer the existing one. */
export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "MEETINGS");
  try {
    return NextResponse.json(await createMeetingType(ctx, await req.json().catch(() => ({}))), { status: 201 });
  } catch (e: unknown) {
    const err = e as { code?: string; existing?: unknown; message?: string };
    if (err?.code === "DUPLICATE") return NextResponse.json({ error: err.message, code: "DUPLICATE", existing: err.existing }, { status: 409 });
    throw e;
  }
});
