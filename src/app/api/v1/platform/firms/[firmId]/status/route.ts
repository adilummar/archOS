import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformActor } from "@/services/platform.service";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    const { status } = await req.json();
    
    if (status !== "ACTIVE" && status !== "SUSPENDED") {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    const firm = await PlatformService.setFirmStatus(actor, (await params).firmId, status);
    return NextResponse.json({ success: true, data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firm status");
  }
}
