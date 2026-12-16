import { NextResponse } from "next/server";
import { withModule } from "@/lib/api-utils";
import { getStatement } from "@/services/collections.service";

/** A client's statement: ?client=c:<clientId>|p:<projectId>&from=YYYY-MM-DD&to=YYYY-MM-DD&projectId=. Admin and Accounts only. */
export const GET = withModule("FINANCE", async (ctx, req: Request) => {
  const s = new URL(req.url).searchParams;
  return NextResponse.json(await getStatement(ctx, { key: s.get("client"), from: s.get("from"), to: s.get("to"), projectId: s.get("projectId") }));
});
