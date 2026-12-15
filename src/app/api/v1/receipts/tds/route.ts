import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { tdsYear } from "@/services/receipt.service";

export const GET = withModule("FINANCE", async (ctx, req: Request) => NextResponse.json(await tdsYear(ctx, new URL(req.url).searchParams.get("fy"))));
