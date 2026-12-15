"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth.store";

/**
 * Minimum gap between background session re-validations triggered by navigation.
 * (Perf audit F-02: this used to call /api/auth/me and rewrite the auth store on
 * EVERY route change, re-rendering every auth-store subscriber app-wide.)
 */
const REVALIDATE_AFTER_MS = 5 * 60 * 1000;

export function DBProvider({ firmSlug }: { firmSlug: string }) {
  const router = useRouter();
  const pathname = usePathname();

  // Always-fresh pathname for the redirect logic without making it an effect dependency.
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const lastCheckedAtRef = useRef(0);
  const inFlightRef = useRef(false);

  async function loadFromDB() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const authRes = await fetch("/api/auth/me");
      if (!authRes.ok) {
        useAuthStore.getState().logout();
        router.push(firmSlug ? `/${firmSlug}/login` : "/");
        return;
      }
      const { user } = await authRes.json();
      if (!user?.firm) {
        useAuthStore.getState().logout();
        router.push(firmSlug ? `/${firmSlug}/login` : "/");
        return;
      }
      lastCheckedAtRef.current = Date.now();
      if (user.mustChangePassword && !(user.role === "admin" && user.firm.onboardingState !== "COMPLETED")) {
        window.location.assign(`/${user.firm.slug || firmSlug}/change-password`);
        return;
      }

      // Only write to the store when something actually changed, so unchanged
      // revalidations do not trigger a global re-render.
      const current = useAuthStore.getState();
      const unchanged =
        !current.isPortal &&
        !!current.user &&
        !!current.firm &&
        JSON.stringify(current.user) === JSON.stringify(user) &&
        JSON.stringify(current.firm) === JSON.stringify(user.firm);
      if (!unchanged) {
        useAuthStore.getState().login(user, user.firm);
      }

      const actualSlug = user.firm.slug as string | undefined;
      if (actualSlug && firmSlug && actualSlug !== firmSlug) {
        const path = pathnameRef.current;
        const suffix = path.startsWith(`/${firmSlug}`)
          ? path.slice(firmSlug.length + 1)
          : "/dashboard";
        router.replace(`/${actualSlug}${suffix || "/dashboard"}`);
      }
    } catch (error) {
      console.error("Failed to load initial data:", error);
    } finally {
      inFlightRef.current = false;
    }
  }

  // Bootstrap once per mount (and if the firm slug in the URL changes).
  useEffect(() => {
    loadFromDB();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmSlug]);

  // Navigation: re-validate the session only if the last check is stale.
  useEffect(() => {
    if (Date.now() - lastCheckedAtRef.current > REVALIDATE_AFTER_MS) {
      loadFromDB();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return null;
}
