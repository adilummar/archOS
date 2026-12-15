import { NextRequest, NextResponse } from "next/server";
import { platformErrorResponse } from "@/lib/platform-api";
import { getPlatformSession } from "@/lib/session";
import { requirePlatformActor } from "@/services/platform.service";
import { confirmTwoStep, disableTwoStep, getTwoStepStatus, startTwoStep } from "@/services/platform-two-step.service";

export async function GET() {
  try {
    const actor = await requirePlatformActor();
    return NextResponse.json({ data: await getTwoStepStatus(actor.id) });
  } catch (err) {
    return platformErrorResponse(err, "two-step status");
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requirePlatformActor();
    const body = await req.json();
    if (body?.action === "start") return NextResponse.json({ data: await startTwoStep(actor, body.password) });
    if (body?.action === "confirm") {
      const { recoveryCodes, sessionVersion } = await confirmTwoStep(actor, body.code);
      const session = await getPlatformSession();
      session.sessionVersion = sessionVersion;
      await session.save();
      return NextResponse.json({ data: { recoveryCodes } });
    }
    if (body?.action === "disable") {
      await disableTwoStep(actor, body.password, body.code);
      return NextResponse.json({ data: { enabled: false } });
    }
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err) {
    return platformErrorResponse(err, "two-step login");
  }
}
