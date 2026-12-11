import { NextRequest, NextResponse } from "next/server";
import { parseNewFirm } from "@/lib/platform-firm-input";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformAuth } from "@/services/platform.service";

export async function GET(req: NextRequest) {
  try {
    await requirePlatformAuth();
    const firms = await PlatformService.listFirms();
    return NextResponse.json({ data: firms });
  } catch (err) {
    return platformErrorResponse(err, "firms");
  }
}

export async function POST(req: NextRequest) {
  try {
    await requirePlatformAuth();
    const firm = await PlatformService.createFirmWithAdmin(parseNewFirm(await req.json()));

    return NextResponse.json({ success: true, data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firms");
  }
}
