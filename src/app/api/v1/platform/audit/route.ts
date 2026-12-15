import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { listPlatformAudit } from "@/services/platform-audit.service";
import { requirePlatformAuth } from "@/services/platform.service";

export async function GET(req: NextRequest) {
  try {
    await requirePlatformAuth();
    const q = req.nextUrl.searchParams;
    return NextResponse.json({ data: await listPlatformAudit({ cursor: q.get("cursor") ?? undefined, firmId: q.get("firmId") ?? undefined, q: q.get("q") ?? undefined, page: q.get("page") ? Number(q.get("page")) : undefined }) });
  } catch (err) {
    return platformErrorResponse(err, "audit log");
  }
}
