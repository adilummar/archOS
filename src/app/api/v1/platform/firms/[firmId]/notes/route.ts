import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { addFirmNote } from "@/services/platform-overview.service";
import { requirePlatformActor } from "@/services/platform.service";

export async function POST(req: NextRequest, { params }: { params: Promise<{ firmId: string }> }) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await addFirmNote(actor, (await params).firmId, (await req.json()).text) });
  } catch (err) {
    return platformErrorResponse(err, "notes");
  }
}
