"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { useAuthStore } from "@/lib/store/auth.store";

export default function QueryProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5,
        refetchOnWindowFocus: false,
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
