import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as CategoryService from "@/services/category.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "PROJECTS");
  const url = new URL(req.url);
  const includeInactive = url.searchParams.get("includeInactive") === "true";
  const hasProjects = url.searchParams.get("hasProjects") === "true";
  const categories = await CategoryService.getCategories(ctx, { includeInactive, hasProjects });
  return NextResponse.json(categories);
});

export const POST = withAuth(async (ctx, req) => {
  await requireFeature(ctx, "PROJECTS");
  const body = await req.json();
  const category = await CategoryService.createCategory(ctx, body);
  return NextResponse.json(category, { status: 201 });
});
