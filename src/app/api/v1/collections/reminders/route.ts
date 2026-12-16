import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { recordReminder } from "@/services/collections.service";

/** Body { invoiceIds, channel }: keeps today's date as "reminded" on each invoice. The app sends nothing itself. */
export const POST = withModule("FINANCE", async (ctx, req) => NextResponse.json(await recordReminder(ctx, await req.json()), { status: 201 }));
