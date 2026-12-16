/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { getSession, sessionVersionOf } from "@/lib/session";
import { getAuthContext, AuthContext } from "@/services/auth.service";
import { compressJsonResponse } from "@/lib/compress-response";
import { requireFeature } from "@/services/feature.service";
import { readOnlyError } from "@/lib/read-only-error";
import { SUSPENDED_MESSAGE } from "@/lib/subscription";

/** The x-test-user-id header is for in-process tests only: ARCHOS_TEST_MODE=1 and never in production (SEC-04). */
export function testUserHeaderAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" && env.ARCHOS_TEST_MODE === "1";
}

type Handler = (ctx: AuthContext, req: NextRequest | Request, ...args: any[]) => Promise<NextResponse>;

/** withAuth for a route that belongs to one module: 403 when the firm does not have it. */
export function withModule(feature: string, handler: Handler) {
  return withAuth(async (ctx, req, ...args) => {
    await requireFeature(ctx, feature);
    return handler(ctx, req, ...args);
  });
}

export function withAuth(handler: Handler) {
  return async (req: Request, ...args: any[]) => {
    try {
      let userId: string | null = null;
      let sessionVersion: number | undefined;
      try {
        const session = await getSession();
        userId = session?.userId || null;
        if (userId) sessionVersion = sessionVersionOf(session);
      } catch (err: any) {
        // In-process tests call handlers with no request scope. Only an explicit test switch, never a server, accepts this (SEC-04).
        if (testUserHeaderAllowed()) {
          const testHeader = req.headers?.get?.("x-test-user-id");
          if (testHeader) {
            userId = testHeader;
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      if (!userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const ctx = await getAuthContext(userId, sessionVersion);
      if (ctx.readOnly && req.method !== "GET" && req.method !== "HEAD") throw readOnlyError();
      // Perf audit C9: gzip large JSON bodies (Next's own compression skips Route Handler responses).
      return await compressJsonResponse(req, await handler(ctx, req, ...args));
    } catch (error: any) {
      console.error("API Error:", error);
      const msg = error.message || "";
      
      if (error instanceof SyntaxError) {
        return NextResponse.json({ error: 'Malformed JSON payload' }, { status: 400 });
      }

      // Check explicit status code attached to application/domain error
      const explicitStatus = Number(error.statusCode || error.status);
      if (
        !Number.isNaN(explicitStatus) &&
        (explicitStatus === 400 ||
          explicitStatus === 401 ||
          explicitStatus === 403 ||
          explicitStatus === 404 ||
          explicitStatus === 409 ||
          explicitStatus === 422)
      ) {
        // Errors raised on purpose by a service (httpError with safe: true) carry a user-facing message that may legitimately say
        // "deleted" / "updated"; only unexpected errors are screened for database details.
        const isDbLeak = !error.safe && /prisma|select|insert|update|delete|table|column|relation|database|stack/i.test(msg);
        const safeMsg = isDbLeak ? "An application request error occurred" : (msg || "Request error");
        return NextResponse.json(error.safe && typeof error.code === "string" ? { error: safeMsg, code: error.code } : { error: safeMsg }, { status: explicitStatus });
      }

      // Check known error codes
      if (error.code === "CONFLICT" || error.code === "P2002" || error.code === "ALREADY_CHECKED_IN" || error.code === "SEGMENT_CONFLICT") {
        return NextResponse.json({ error: msg && !/prisma/i.test(msg) ? msg : "A resource conflict occurred" }, { status: 409 });
      }
      if (error.code === "NOT_FOUND" || error.code === "P2025") {
        return NextResponse.json({ error: msg && !/prisma/i.test(msg) ? msg : "Resource not found" }, { status: 404 });
      }
      if (error.code === "FORBIDDEN") {
        return NextResponse.json({ error: msg && !/prisma/i.test(msg) ? msg : "Forbidden" }, { status: 403 });
      }
      if (error.code === "UNAUTHORIZED") {
        return NextResponse.json({ error: msg && !/prisma/i.test(msg) ? msg : "Unauthorized" }, { status: 401 });
      }
      if (error.code === "VALIDATION_ERROR" || error.code === "MISSING_FIELD") {
        return NextResponse.json({ error: msg && !/prisma/i.test(msg) ? msg : "Validation error" }, { status: 422 });
      }

      if (msg === "Unauthorized" || msg.includes("Unauthorized") || msg.includes("Forbidden")) {
        return NextResponse.json({ error: msg }, { status: 403 });
      }
      if (msg === "PASSWORD_CHANGE_REQUIRED") {
        return NextResponse.json({ error: "Change your temporary password to continue", code: "PASSWORD_CHANGE_REQUIRED" }, { status: 403 });
      }
      if (msg === "USER_DEACTIVATED") {
        return NextResponse.json({ error: "User is deactivated" }, { status: 403 });
      }
      if (msg === "FIRM_SUSPENDED") {
        return NextResponse.json({ error: SUSPENDED_MESSAGE, code: "FIRM_SUSPENDED" }, { status: 403 });
      }
      if (msg.startsWith("FEATURE_DISABLED")) {
        return NextResponse.json({ error: "Feature not enabled for this firm" }, { status: 403 });
      }
      if (msg.toLowerCase().includes("not found")) {
        return NextResponse.json({ error: msg }, { status: 404 });
      }
      if (
        msg.toLowerCase().includes("validation") ||
        msg.toLowerCase().includes("required") ||
        msg.toLowerCase().includes("invalid") ||
        msg.toLowerCase().includes("cannot") ||
        msg.toLowerCase().includes("must be") ||
        msg.toLowerCase().includes("lead time") ||
        msg.toLowerCase().includes("not a member") ||
        msg.toLowerCase().includes("assignee")
      ) {
        return NextResponse.json({ error: msg }, { status: 422 });
      }
      if (msg.toLowerCase().includes('conflict') || msg.toLowerCase().includes('already exists') || msg.toLowerCase().includes('unique constraint')) {
        return NextResponse.json({ error: msg }, { status: 409 });
      }

      return NextResponse.json(
        { error: "Internal Server Error" },
        { status: 500 }
      );
    }
  };
}



