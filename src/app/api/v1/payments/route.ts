import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getPaymentsOverview } from "@/services/payment.service";

export const GET = withModule("FINANCE", async (ctx) => NextResponse.json(await getPaymentsOverview(ctx)));
