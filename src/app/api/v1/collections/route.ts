import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getOutstanding } from "@/services/collections.service";

/** Who owes what (step 3c). Admin and Accounts only: checked in the service. */
export const GET = withModule("FINANCE", async (ctx) => NextResponse.json(await getOutstanding(ctx)));
