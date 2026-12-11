import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformActor, requirePlatformAuth } from "@/services/platform.service";

export async function GET(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    await requirePlatformAuth();
    const firm = await PlatformService.getFirm((await params).firmId);
    if (!firm) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firm");
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    const body = await req.json();
    const firm = await PlatformService.updateFirm(actor, (await params).firmId, body);
    return NextResponse.json({ data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firm");
  }
}

/** Permanent. Body: { confirmName }. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    await PlatformService.deleteFirm(actor, (await params).firmId, (await req.json()).confirmName);
    return NextResponse.json({ success: true });
  } catch (err) {
    return platformErrorResponse(err, "firm");
  }
}
