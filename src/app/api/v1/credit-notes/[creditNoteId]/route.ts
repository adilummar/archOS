import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getCreditNote } from "@/services/receipt.service";

type Params = { params: Promise<{ creditNoteId: string }> };
export const GET = withModule("FINANCE", async (ctx, _req, { params }: Params) => NextResponse.json(await getCreditNote(ctx, (await params).creditNoteId)));
