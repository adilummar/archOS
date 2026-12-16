import { withAuthTx } from "@/lib/db-tx";
import type { ProjectUsage } from "@/lib/project-usage";
import { getProjectUsageTx } from "./project-limit.service";
import type { AuthContext } from "@/services/auth.service";

export interface FirmSettingsData {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  address: string;
  phone: string;
  email: string;
  gstin: string | null;
  website: string | null;
  planType: string;
  /** The plan, its live-project limit and how many are in use. */
  usage: ProjectUsage;
  priorityPeriodDays: number;
  minimumTaskLeadTimeDays: number;
  timezone: string;
  officeStartTime: string;
  officeEndTime?: string | null;
  /** Minutes after officeStartTime during which a check-in still counts as on time (0 = no grace). */
  lateGraceMinutes: number;
  annualLeaveQuota: number;
  workweekDays: number[];
  saturdayPolicy?: string;
  enabledFeatures: string[];
  status: string;
  // Portal preferences (stored in firm config or defaults)
  defaultFileRequestWindowDays: number;
  clientApprovalReminderDays: number;
  clientApprovalEscalateDays: number;
  maxClientSessions: number;
  drawingNumberingEnabled: boolean;
  defaultCurrency?: string;
  defaultFeeStructure?: string;
}

export interface UpdateFirmSettingsInput {
  name?: string;
  phone?: string;
  address?: string;
  email?: string;
  website?: string | null;
  priorityPeriodDays?: number;
  minimumTaskLeadTimeDays?: number;
  timezone?: string;
  officeStartTime?: string;
  officeEndTime?: string | null;
  lateGraceMinutes?: number;
  annualLeaveQuota?: number;
  workweekDays?: number[];
  saturdayPolicy?: string;
  defaultFileRequestWindowDays?: number;
  clientApprovalReminderDays?: number;
  clientApprovalEscalateDays?: number;
  maxClientSessions?: number;
  drawingNumberingEnabled?: boolean;
  defaultCurrency?: string;
  defaultFeeStructure?: string;
}

export async function getFirmSettings(ctx: AuthContext): Promise<FirmSettingsData> {
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findUnique({
      where: { id: ctx.firmId },
      select: {
        id: true,
        name: true,
        slug: true,
        logo: true,
        address: true,
        phone: true,
        email: true,
        gstin: true,
        website: true,
        planType: true,
        priorityPeriodDays: true,
        minimumTaskLeadTimeDays: true,
        timezone: true,
        officeStartTime: true,
        officeEndTime: true,
        lateGraceMinutes: true,
        annualLeaveQuota: true,
        workweekDays: true,
        saturdayPolicy: true,
        enabledFeatures: true,
        status: true,
      },
    });

    if (!firm) {
      throw new Error("Firm not found");
    }

    return {
      ...firm,
      usage: await getProjectUsageTx(tx, ctx.firmId),
      defaultCurrency: "INR",
      defaultFeeStructure: "per_stage",
      defaultFileRequestWindowDays: 7,
      clientApprovalReminderDays: 3,
      clientApprovalEscalateDays: 7,
      maxClientSessions: 3,
      drawingNumberingEnabled: true,
    };
  });
}

export async function updateFirmSettings(
  ctx: AuthContext,
  data: UpdateFirmSettingsInput
): Promise<FirmSettingsData> {
  if (ctx.role !== "admin") {
    throw new Error("Unauthorized: Only Admin can update firm settings");
  }

  return withAuthTx(ctx, async (tx) => {
    const existing = await tx.firm.findUnique({
      where: { id: ctx.firmId },
    });

    if (!existing) {
      throw new Error("Firm not found");
    }

    // Input sanitization & validation
    const updateData: any = {};

    if (data.name !== undefined) {
      const trimmed = data.name.trim();
      if (!trimmed) throw new Error("Firm name cannot be empty");
      updateData.name = trimmed;
    }

    if (data.phone !== undefined) {
      updateData.phone = data.phone.trim();
    }

    if (data.address !== undefined) {
      updateData.address = data.address.trim();
    }

    if (data.email !== undefined) {
      const email = data.email.trim().toLowerCase();
      if (!email.includes("@")) throw new Error("Invalid email address");
      updateData.email = email;
    }

    if (data.website !== undefined) {
      updateData.website = data.website ? data.website.trim() : null;
    }

    if (data.priorityPeriodDays !== undefined) {
      const val = Number(data.priorityPeriodDays);
      if (isNaN(val) || val < 1) throw new Error("Priority period days must be at least 1");
      updateData.priorityPeriodDays = val;
    }

    if (data.minimumTaskLeadTimeDays !== undefined) {
      const val = Number(data.minimumTaskLeadTimeDays);
      if (isNaN(val) || val < 0) throw new Error("Minimum task lead time days cannot be negative");
      updateData.minimumTaskLeadTimeDays = val;
    }

    if (data.annualLeaveQuota !== undefined) {
      const val = Number(data.annualLeaveQuota);
      if (isNaN(val) || val < 0) throw new Error("Annual leave quota cannot be negative");
      updateData.annualLeaveQuota = val;
    }

    if (data.officeStartTime !== undefined) {
      const time = data.officeStartTime.trim();
      if (!/^\d{2}:\d{2}$/.test(time)) throw new Error("Office start time must be in HH:MM format");
      updateData.officeStartTime = time;
    }

    if (data.officeEndTime !== undefined) {
      const time = data.officeEndTime ? data.officeEndTime.trim() : null;
      if (time && !/^\d{2}:\d{2}$/.test(time)) throw new Error("Office end time must be in HH:MM format");
      updateData.officeEndTime = time;
    }

    if (data.lateGraceMinutes !== undefined) {
      const grace = data.lateGraceMinutes as unknown;
      // Strictly a number: Number(null) / Number("") would silently become 0.
      if (typeof grace !== "number" || !Number.isInteger(grace) || grace < 0 || grace > 240) {
        throw new Error("Late grace period must be a whole number of minutes between 0 and 240");
      }
      updateData.lateGraceMinutes = grace;
    }

    if (data.timezone !== undefined) {
      updateData.timezone = data.timezone.trim();
    }

    if (data.workweekDays !== undefined && Array.isArray(data.workweekDays)) {
      updateData.workweekDays = data.workweekDays;
    }

    if (data.saturdayPolicy !== undefined) {
      const valid = ["all_off", "all_working", "second_fourth_off", "first_third_off"];
      if (!valid.includes(data.saturdayPolicy)) {
        throw new Error(`Invalid saturdayPolicy. Expected one of: ${valid.join(", ")}`);
      }
      updateData.saturdayPolicy = data.saturdayPolicy;
    }

    // The older single quota and the Annual leave type stay the same number (the leave policy reads the type).
    if (updateData.annualLeaveQuota !== undefined) {
      await tx.leaveType.updateMany({ where: { firmId: ctx.firmId, code: "annual" }, data: { yearlyDays: updateData.annualLeaveQuota } });
    }

    const updated = await tx.firm.update({
      where: { id: ctx.firmId },
      data: updateData,
      select: {
        id: true,
        name: true,
        slug: true,
        logo: true,
        address: true,
        phone: true,
        email: true,
        gstin: true,
        website: true,
        planType: true,
        priorityPeriodDays: true,
        minimumTaskLeadTimeDays: true,
        timezone: true,
        officeStartTime: true,
        officeEndTime: true,
        lateGraceMinutes: true,
        annualLeaveQuota: true,
        workweekDays: true,
        saturdayPolicy: true,
        enabledFeatures: true,
        status: true,
      },
    });

    // Record audit log entry
    await tx.activityLog.create({
      data: {
        firmId: ctx.firmId,
        userId: ctx.userId,
        entity: "firm",
        entityId: ctx.firmId,
        action: "UPDATE",
        description: `Firm settings updated by admin`,
      },
    });

    return {
      ...updated,
      usage: await getProjectUsageTx(tx, ctx.firmId),
      defaultCurrency: data.defaultCurrency ?? "INR",
      defaultFeeStructure: data.defaultFeeStructure ?? "per_stage",
      defaultFileRequestWindowDays: data.defaultFileRequestWindowDays ?? 7,
      clientApprovalReminderDays: data.clientApprovalReminderDays ?? 3,
      clientApprovalEscalateDays: data.clientApprovalEscalateDays ?? 7,
      maxClientSessions: data.maxClientSessions ?? 3,
      drawingNumberingEnabled: data.drawingNumberingEnabled ?? true,
    };
  });
}
