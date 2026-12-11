import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { PlanService } from "@/services/plan.service";
import { requirePlatformActor, requirePlatformAuth } from "@/services/platform.service";

export async function GET() {
  try {
    await requirePlatformAuth();
    return NextResponse.json({ data: await PlanService.listPlans() });
  } catch (err) {
    return platformErrorResponse(err, "plans");
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await PlanService.createPlan(actor, await req.json()) });
  } catch (err) {
    return platformErrorResponse(err, "plans");
  }
}
