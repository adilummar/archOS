import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { deleteFirmNote } from "@/services/platform-overview.service";
import { requirePlatformActor } from "@/services/platform.service";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ firmId: string; noteId: string }> }) {
  try {
    await requirePlatformActor();
    const { firmId, noteId } = await params;
    await deleteFirmNote(firmId, noteId);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    return platformErrorResponse(err, "notes");
  }
}
