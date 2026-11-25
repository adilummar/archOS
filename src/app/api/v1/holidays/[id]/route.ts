import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as HolidayService from "@/services/holiday.service";

export const dynamic = "force-dynamic";

export const PUT = withAuth(async (ctx, req, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const body = await req.json();
  const updated = await HolidayService.updateFirmHoliday(ctx, id, body);
  return NextResponse.json(updated);
});

export const DELETE = withAuth(async (ctx, req, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const res = await HolidayService.deleteFirmHoliday(ctx, id);
  return NextResponse.json(res);
});
