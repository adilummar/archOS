import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformAuth } from "@/services/platform.service";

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
    await requirePlatformAuth();
    const body = await req.json();
    const firm = await PlatformService.updateFirm((await params).firmId, body);
    return NextResponse.json({ data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firm");
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    await requirePlatformAuth();
    await PlatformService.deleteFirm((await params).firmId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return platformErrorResponse(err, "firm");
  }
}
