"use client";

import { useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { LogIn, Eye, EyeOff } from "lucide-react";
import { AuthCard, AuthError, authButtonStyle, authInputStyle, authLabelStyle } from "@/components/auth/AuthCard";
import { ToastProvider } from "@/components/shared/Toast";
import { toast } from "@/lib/store/toast.store";
import { useAuthStore } from "@/lib/store/auth.store";
import { useFirmStore } from "@/lib/store/firm.store";
import { clearTenantPersistedState } from "@/lib/reset-tenant-state";
import type { Firm, User, Role } from "@/lib/store/types";

export default function LoginPage() {
  const params = useParams<{ firmSlug: string }>();
  const router = useRouter();
  const firmSlug = params.firmSlug;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const doLogin = async (loginEmail: string, loginPass: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail.trim(), password: loginPass, firmSlug }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Login failed. Please try again.");
        return;
      }

      // Session cookie is now set server-side (httpOnly).
      // Hydrate Zustand UI state from the authoritative server response.
      const { user: dbUser } = data as {
        user: {
          id: string;
          firmId: string;
          name: string;
          role: string;
          mustChangePassword: boolean;
          firm: {
            id: string;
            name: string;
            slug: string;
            email: string;
            phone: string;
            address: string;
            gstin?: string;
            website?: string;
            logo?: string;
            planType: string;
            createdAt: string;
          };
        };
      };

      // Build the Zustand-compatible firm object
      const firm: Firm = {
        id: dbUser.firm.id,
        name: dbUser.firm.name,
        slug: (dbUser.firm as any).slug || "",
        status: (dbUser.firm as any).status || "ACTIVE",
        onboardingState: (dbUser.firm as any).onboardingState || "COMPLETED",
        enabledFeatures: (dbUser.firm as any).enabledFeatures || [],
        logo: dbUser.firm.logo,
        address: dbUser.firm.address,
        phone: dbUser.firm.phone,
        email: dbUser.firm.email,
        gstin: dbUser.firm.gstin ?? "",
        website: dbUser.firm.website,
        planType: dbUser.firm.planType as Firm["planType"],
        priorityPeriodDays: 7,
        minimumTaskLeadTimeDays: 3,
        settings: {
          defaultFileRequestWindowDays: 7,
          clientApprovalReminderDays: 3,
          clientApprovalEscalateDays: 7,
          defaultCurrency: "INR",
          drawingNumberingEnabled: true,
          maxClientSessions: 3,
          portalBranding: {},
        },
        createdAt: dbUser.firm.createdAt,
      };

      const user: User = {
        id: dbUser.id,
        firmId: dbUser.firmId,
        name: dbUser.name,
        email: loginEmail.trim(),
        phone: "",
        role: dbUser.role as Role,
        designation: "",
        avatarInitials: dbUser.name.slice(0, 2).toUpperCase(),
        avatarColor: "#E85D04",
        costRatePerHour: 0,
        joinedAt: new Date().toISOString(),
        status: "active",
        mustChangePassword: dbUser.mustChangePassword,
      };

      clearTenantPersistedState();
      // Populate UI state (Zustand) — NOT used for authorization
      useAuthStore.getState().login(user, firm);
      useFirmStore.getState().addFirm(firm);

      toast(`Welcome back, ${dbUser.name}!`, "success");
      const destSlug = dbUser.firm.slug || firmSlug;
      const settingUp = (dbUser.firm as { onboardingState?: string }).onboardingState !== "COMPLETED";
      // The first Admin changes the temporary password as step 1 of the setup; everybody else on its own page.
      const destPage = dbUser.mustChangePassword && !(settingUp && dbUser.role === "admin")
        ? "change-password"
        : settingUp ? "onboarding" : "dashboard";
      window.location.assign(`/${destSlug}/${destPage}`);
    } catch {
      setError("Network error. Please check your connection.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Email and password are required.");
      return;
    }
    await doLogin(email, password);
  };

  return (
    <>
      <ToastProvider />
      <AuthCard title="Sign in">
        {error && <AuthError>{error}</AuthError>}
        <form onSubmit={handleSubmit} noValidate style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label htmlFor="email" style={authLabelStyle}>Email</label>
            <input id="email" name="email" type="text" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="you@firm.com" autoComplete="username" autoCapitalize="none" autoCorrect="off" required disabled={loading} style={authInputStyle} />
          </div>
          <div>
            <label htmlFor="password" style={authLabelStyle}>Password</label>
            <div style={{ position: "relative" }}>
              <input id="password" name="password" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••" autoComplete="current-password" required disabled={loading} style={{ ...authInputStyle, padding: "9px 40px 9px 12px" }} />
              <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((v) => !v)}
                style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "var(--color-text-secondary)", padding: 0, display: "flex" }}>
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <button type="submit" disabled={loading} style={authButtonStyle(loading)}>
            {loading ? (
              <span style={{ width: 16, height: 16, border: "2px solid currentColor", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.7s linear infinite", display: "inline-block" }} />
            ) : (
              <LogIn size={16} strokeWidth={2} />
            )}
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </AuthCard>
    </>
  );
}
