"use client";
/** Proposals carry the fee: Admin and Accounts only (the API refuses everybody else as well). Module CRM: enforced by the app layout. */
import { RoleGuard } from "@/components/shared/RoleGuard";

export default function ProposalsLayout({ children }: { children: React.ReactNode }) {
  return <RoleGuard allowedRoles={["admin", "accounts"]}>{children}</RoleGuard>;
}
