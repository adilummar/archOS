import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformAuth } from "@/services/platform.service";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    await requirePlatformAuth();
    const { status } = await req.json();
    
    if (status !== "ACTIVE" && status !== "SUSPENDED") {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    const firm = await PlatformService.setFirmStatus((await params).firmId, status);
    return NextResponse.json({ success: true, data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firm status");
  }
}
