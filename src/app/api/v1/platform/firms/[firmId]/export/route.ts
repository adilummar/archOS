import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { exportFirm } from "@/services/firm-export.service";
import { requirePlatformActor } from "@/services/platform.service";

/** POST, because every download is recorded. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    const { fileName, data } = await exportFirm(actor, (await params).firmId);
    return new NextResponse(new Uint8Array(data), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" },
    });
  } catch (err) {
    return platformErrorResponse(err, "export");
  }
}
