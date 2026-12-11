import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { createClient, listClients } from "@/services/client.service";

/** The client directory (Admin, Accounts). GET /api/v1/clients stays the name picker of the New project form. */
export const GET = withModule("CRM|FINANCE", async (ctx) => NextResponse.json(await listClients(ctx)));
export const POST = withModule("CRM|FINANCE", async (ctx, req) => NextResponse.json(await createClient(ctx, await req.json()), { status: 201 }));
