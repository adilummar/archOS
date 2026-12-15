import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { getFirmCare } from "@/services/platform-overview.service";
import { requirePlatformAuth } from "@/services/platform.service";

/** Usage and notes. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    await requirePlatformAuth();
    return NextResponse.json({ data: await getFirmCare((await params).firmId) });
  } catch (err) {
    return platformErrorResponse(err, "firm care");
  }
}
