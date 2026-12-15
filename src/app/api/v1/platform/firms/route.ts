import { NextRequest, NextResponse } from "next/server";
import { parseNewFirm } from "@/lib/platform-firm-input";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlatformService, requirePlatformActor, requirePlatformAuth } from "@/services/platform.service";

export async function GET(req: NextRequest) {
  try {
    await requirePlatformAuth();
    const p = req.nextUrl.searchParams;
    const result = await PlatformService.listFirmsPage({ q: p.get("q") ?? undefined, archived: p.get("archived") === "1", page: p.get("page") ? Number(p.get("page")) : undefined, pageSize: p.get("pageSize") ? Number(p.get("pageSize")) : undefined });
    // Without ?page= the answer is every firm, as before; with it, one page and the totals.
    return NextResponse.json(p.get("page") ? { data: result.rows, meta: result.meta } : { data: result.rows });
  } catch (err) {
    return platformErrorResponse(err, "firms");
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requirePlatformActor();
    const firm = await PlatformService.createFirmWithAdmin(actor, parseNewFirm(await req.json()));

    return NextResponse.json({ success: true, data: firm });
  } catch (err) {
    return platformErrorResponse(err, "firms");
  }
}
