import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-utils";
import * as HolidayService from "@/services/holiday.service";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (ctx, req) => {
  const url = new URL(req.url);
  const yearParam = url.searchParams.get("year");
  const year = yearParam ? parseInt(yearParam, 10) : undefined;

  const [holidays, calendar] = await Promise.all([
    HolidayService.getFirmHolidays(ctx, year),
    HolidayService.getFirmCalendar(ctx),
  ]);

  return NextResponse.json({
    holidays,
    calendar,
  });
});

export const POST = withAuth(async (ctx, req) => {
  const body = await req.json();
  const holiday = await HolidayService.createFirmHoliday(ctx, body);
  return NextResponse.json(holiday, { status: 201 });
});
