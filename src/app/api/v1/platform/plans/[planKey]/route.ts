import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlanService } from "@/services/plan.service";
import { requirePlatformActor } from "@/services/platform.service";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ planKey: string }> }) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await PlanService.updatePlan(actor, (await params).planKey, await req.json()) });
  } catch (err) {
    return platformErrorResponse(err, "plans");
  }
}
