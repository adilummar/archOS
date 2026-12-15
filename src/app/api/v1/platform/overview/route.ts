import { NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { getOverview } from "@/services/platform-overview.service";
import { requirePlatformAuth } from "@/services/platform.service";

export async function GET() {
  try {
    await requirePlatformAuth();
    return NextResponse.json({ data: await getOverview() });
  } catch (err) {
    return platformErrorResponse(err, "overview");
  }
}
