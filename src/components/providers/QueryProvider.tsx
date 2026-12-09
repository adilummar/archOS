"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { useAuthStore } from "@/lib/store/auth.store";

export default function QueryProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        // Cached data is still painted instantly; it is only re-checked in the background when older than this.
        // Was 5 min with no focus refetch, which left screens showing old data until a full page reload
        // whenever a save forgot to invalidate them or another user changed something.
        staleTime: 30_000,
        // Returning to the tab re-checks the screen's (stale) queries, so other users' changes appear without a reload.
        refetchOnWindowFocus: true,
        retry: (failureCount, error: any) => {
          // Do not retry authorization or feature disabled errors
          if (error?.status === 401 || error?.status === 403) return false;
          return failureCount < 3;
        }
      },
    },
  }));

  const user = useAuthStore((s) => s.user);
  const firm = useAuthStore((s) => s.firm);

  // Last established identity ("userId|firmId"), or null when nobody is signed in.
  const identityRef = useRef<string | null>(null);

  useEffect(() => {
    const identity = user?.id && firm?.id ? `${user.id}|${firm.id}` : null;
    const previous = identityRef.current;
    identityRef.current = identity;

    // Drop cached data when an ESTABLISHED identity ends or changes (logout, different user, firm switch) so
    // no tenant data can leak across identities. Deliberately NOT on first mount / first sign-in:
    // queryClient.clear() destroys queries and CANCELS requests that child components started in the same
    // commit (their effects run before this one), leaving them stuck in "loading" forever. The old code only
    // worked because DBProvider.login() caused an extra re-render that re-created the cancelled queries.
    if (previous === null || previous === identity) return;
    if (identity === null) {
      queryClient.clear(); // signed out: nothing is mounted that needs data
    } else {
      queryClient.resetQueries(); // identity changed: wipe data AND refetch whatever is still mounted
    }
  }, [user?.id, firm?.id, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      {children}
    </QueryClientProvider>
  );
}
