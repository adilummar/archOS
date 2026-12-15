import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as CategoryService from "@/services/category.service";
import { requireFeature } from "@/services/feature.service";

export const dynamic = "force-dynamic";

export const PATCH = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const body = await req.json();
  const updated = await CategoryService.updateCategory(ctx, params.categoryId, body);
  return NextResponse.json(updated);
});

export const DELETE = withAuth(async (ctx, req, context: any) => {
  await requireFeature(ctx, "PROJECTS");
  const params = await context.params;
  const url = new URL(req.url);
  const replacementCategoryId = url.searchParams.get("replacementCategoryId") || undefined;
  const result = await CategoryService.deleteCategory(ctx, params.categoryId, replacementCategoryId);
  return NextResponse.json(result);
});
