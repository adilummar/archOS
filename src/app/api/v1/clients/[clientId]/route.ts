import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { deleteClient, getClient, updateClient } from "@/services/client.service";

type Params = { params: Promise<{ clientId: string }> };
export const GET = withModule("CRM|FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getClient(ctx, (await params).clientId)));
export const PATCH = withModule("CRM|FINANCE", async (ctx, req, { params }: Params) => NextResponse.json(await updateClient(ctx, (await params).clientId, await req.json())));
export const DELETE = withModule("CRM|FINANCE", async (ctx, _req, { params }: Params) => {
  await deleteClient(ctx, (await params).clientId);
  return NextResponse.json({ ok: true });
});
