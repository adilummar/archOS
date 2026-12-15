import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformActor } from "@/services/platform.service";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    const { userId, newPassword } = await req.json();

    if (typeof userId !== "string" || typeof newPassword !== "string" || !userId || !newPassword) {
      return NextResponse.json({ error: "Missing userId or newPassword" }, { status: 400 });
    }

    await PlatformService.resetUserPassword(actor, (await params).firmId, userId, newPassword);
    return NextResponse.json({ success: true });
  } catch (err) {
    return platformErrorResponse(err, "password reset");
  }
}
