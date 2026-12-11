"use client";

import { RoleGuard } from "@/components/shared/RoleGuard";

export default function ClientsLayout({ children }: { children: React.ReactNode }) {
  return <RoleGuard allowedRoles={["admin", "accounts"]}>{children}</RoleGuard>;
}
