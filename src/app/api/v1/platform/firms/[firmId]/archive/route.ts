import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformActor } from "@/services/platform.service";

type Ctx = { params: Promise<{ firmId: string }> };

/** Archive. Body: { reason }. */
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const actor = await requirePlatformActor();
    await PlatformService.archiveFirm(actor, (await params).firmId, (await req.json()).reason);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return platformErrorResponse(err, "archive");
  }
}

/** Restore. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const actor = await requirePlatformActor();
    await PlatformService.restoreFirm(actor, (await params).firmId);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return platformErrorResponse(err, "archive");
  }
}
