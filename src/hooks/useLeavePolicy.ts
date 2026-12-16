import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { invalidateCalendarData } from "@/lib/query-invalidation";
import type { LeaveBalanceRow } from "@/lib/leave-balance";

/** Mirrors LeavePolicy in src/services/leave-policy.service.ts (the server is the source of truth). */
export interface LeaveTypeDto {
  id: string | null;
  code: string;
  name: string;
  yearlyDays: number | null;
  carryForwardMax: number;
  startYear: number;
  sortOrder: number;
  active: boolean;
}
export interface LeavePolicyDto {
  leaveYearStartMonth: number;
  allowHalfDayLeave: boolean;
  leaveOverBalance: "warn" | "block";
  leaveGrantBy: "admin" | "admin_and_lead";
  types: LeaveTypeDto[];
  currentYear: number;
  currentYearLabel: string;
  timezone: string;
}
export interface LeavePerson {
  id: string;
  name: string;
  role: string;
  designation?: string | null;
  avatarInitials?: string | null;
  avatarColor?: string | null;
}
export interface LeaveBalancesDto {
  year: number;
  yearLabel: string;
  policy: LeavePolicyDto;
  canGrant: boolean;
  canSetAllowance: boolean;
  people: Array<{ user: LeavePerson; rows: LeaveBalanceRow[] }>;
}
export interface PersonLeaveDto {
  user: LeavePerson;
  year: number;
  yearLabel: string;
  policy: LeavePolicyDto;
  rows: LeaveBalanceRow[];
  allowances: Array<{ id: string; typeCode: string; year: number; days: number; createdAt: string; setBy: { id: string; name: string } }>;
  adjustments: Array<{ id: string; typeCode: string; year: number; days: number; reason: string; createdAt: string; givenBy: { id: string; name: string } }>;
  canGrant: boolean;
  canSetAllowance: boolean;
}
export interface LeaveCheckPart {
  year: number;
  yearLabel: string;
  days: number;
  typeName: string;
  limited: boolean;
  left: number | null;
  leftAfter: number | null;
  over: boolean;
}
export interface LeavePreviewDto {
  days: number;
  over: boolean;
  blocked: boolean;
  parts: LeaveCheckPart[];
}

export const leavePolicyKeys = {
  policy: (firmId: string) => ["leave", firmId, "policy"] as const,
  balances: (firmId: string, year?: number) => ["leave", firmId, "balances", year ?? "current"] as const,
  person: (firmId: string, userId: string, year?: number) => ["leave", firmId, "person", userId, year ?? "current"] as const,
};

export function useLeavePolicy(firmId: string) {
  return useQuery({
    queryKey: leavePolicyKeys.policy(firmId),
    queryFn: () => api.get<LeavePolicyDto>("/api/v1/leave/policy"),
    enabled: !!firmId,
    staleTime: 60_000,
  });
}

export function useLeaveBalances(firmId: string, year?: number, enabled = true) {
  return useQuery({
    queryKey: leavePolicyKeys.balances(firmId, year),
    queryFn: () => api.get<LeaveBalancesDto>(`/api/v1/leave/balances${year ? `?year=${year}` : ""}`),
    enabled: !!firmId && enabled,
  });
}

export function usePersonLeave(firmId: string, userId: string | null, year?: number) {
  return useQuery({
    queryKey: leavePolicyKeys.person(firmId, userId || "", year),
    queryFn: () => api.get<PersonLeaveDto>(`/api/v1/leave/balances?userId=${encodeURIComponent(userId || "")}${year ? `&year=${year}` : ""}`),
    enabled: !!firmId && !!userId,
  });
}

export function useLeavePolicyMutations() {
  const qc = useQueryClient();
  // Every leave screen (requests, balances, staff list, person page) reads from these numbers.
  const invalidate = () => invalidateCalendarData(qc);
  return {
    savePolicy: useMutation({
      mutationFn: (data: Partial<Omit<LeavePolicyDto, "types">> & { types?: Array<Partial<LeaveTypeDto>> }) => api.put<LeavePolicyDto>("/api/v1/leave/policy", data),
      onSuccess: invalidate,
    }),
    setAllowance: useMutation({
      mutationFn: (data: { userId: string; typeCode: string; year: number; days: number }) => api.post<unknown>("/api/v1/leave/allowances", data),
      onSuccess: invalidate,
    }),
    addAdjustment: useMutation({
      mutationFn: (data: { userId: string; typeCode: string; year: number; days: number; reason: string }) => api.post<unknown>("/api/v1/leave/adjustments", data),
      onSuccess: invalidate,
    }),
  };
}

export function previewLeaveRequest(data: { type: string; startDate: string; endDate: string; halfDay?: string | null }) {
  return api.post<LeavePreviewDto>("/api/v1/leave/preview", data);
}

/** "2.5" / "1" / "−0.5": half days without trailing zeros, a real minus sign for negatives. */
export function fmtDays(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const s = String(Math.abs(Math.round(n * 2) / 2));
  return n < 0 ? `−${s}` : s;
}
