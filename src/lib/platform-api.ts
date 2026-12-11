import { NextResponse } from "next/server";

/** One place that turns a platform route's error into a response: deliberate messages pass through, everything else stays generic. */
export function platformErrorResponse(err: unknown, where: string): NextResponse {
  const e = err as { message?: string; statusCode?: number; safe?: boolean; code?: string };
  if (e?.message === "UNAUTHORIZED") return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  if (e?.message === "DUPLICATE_ADMIN_EMAIL") return NextResponse.json({ error: "Admin email already in use" }, { status: 409 });
  if (e?.message === "DUPLICATE_FIRM_SLUG") return NextResponse.json({ error: "Firm slug already in use" }, { status: 409 });
  if (e?.safe && e.statusCode) return NextResponse.json({ error: e.message }, { status: e.statusCode });
  if (err instanceof SyntaxError) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  if (e?.code === "P2025") return NextResponse.json({ error: "Not found" }, { status: 404 });
  console.error(`[platform] ${where}:`, err);
  return NextResponse.json({ error: "Server error" }, { status: 500 });
}
