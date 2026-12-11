import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import { getCompanyDetails, saveCompanyDetails } from "@/services/company-details.service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx) => NextResponse.json(await getCompanyDetails(ctx)));
export const PUT = withAuth(async (ctx, req) => NextResponse.json(await saveCompanyDetails(ctx, await req.json())));
