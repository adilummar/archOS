import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as StaffWorkspaceService from "@/services/staff-workspace.service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx) => {
  try {
    const data = await StaffWorkspaceService.getStaffWorkspaceData(ctx);
    return NextResponse.json(data);
  } catch (error: any) {
    console.error("Staff workspace error:", error);
    const status = error.statusCode || error.status || 500;
    return NextResponse.json(
      { error: error.message || "Failed to load staff workspace" },
      { status }
    );
  }
});
