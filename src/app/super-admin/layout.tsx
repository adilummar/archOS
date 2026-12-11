"use client";
import { ReactNode } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";

export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const isLoginPage = pathname === "/super-admin/login";

  const handleSignOut = async () => {
    await fetch("/api/auth/super-admin/logout", { method: "POST" });
    router.push("/super-admin/login");
  };

  return (
    <div className="flex max-md:flex-col h-screen max-md:h-dvh print:block print:h-auto print:bg-white bg-canvas text-primary font-sans text-sm">
      {!isLoginPage && (<aside className="print:hidden w-64 bg-sidebar border-r border-border flex flex-col p-4 shrink-0 max-md:w-full max-md:flex-row max-md:flex-wrap max-md:items-center max-md:p-2 max-md:border-r-0 max-md:border-b">
        <div className="mb-8 px-2 max-md:mb-0 max-md:flex-1">
          <h1 className="font-bold text-lg text-accent tracking-wider">ARCH OS <span className="text-xs text-muted">PLATFORM</span></h1>
        </div>
        <nav className="flex flex-col gap-2 flex-1 max-md:flex-row max-md:order-last max-md:basis-full max-md:gap-0 max-md:justify-between max-md:overflow-x-auto max-md:[&>a]:px-1">
          <Link href="/super-admin" className="px-3 py-2 rounded hover:bg-accent-muted text-muted hover:text-accent transition-colors">Dashboard</Link>
          <Link href="/super-admin/firms" className="px-3 py-2 rounded hover:bg-accent-muted text-muted hover:text-accent transition-colors">Firms</Link>
          <Link href="/super-admin/plans" className="px-3 py-2 rounded hover:bg-accent-muted text-muted hover:text-accent transition-colors">Plans</Link>
          <Link href="/super-admin/billing" className="px-3 py-2 rounded hover:bg-accent-muted text-muted hover:text-accent transition-colors">Billing</Link>
          <Link href="/super-admin/activity" className="px-3 py-2 rounded hover:bg-accent-muted text-muted hover:text-accent transition-colors">Activity</Link>
          <Link href="/super-admin/settings" className="px-3 py-2 rounded hover:bg-accent-muted text-muted hover:text-accent transition-colors">Settings</Link>
        </nav>
        <button 
          className="text-left px-3 py-2 text-danger hover:bg-danger/10 rounded transition-colors cursor-pointer border-none bg-transparent"
          onClick={handleSignOut}
        >
          Sign Out
        </button>
      </aside>)}
      <main className={`flex-1 overflow-auto bg-canvas relative print:overflow-visible print:bg-white ${isLoginPage ? "" : "p-8 max-md:p-4 print:p-0"}`}>
        {children}
      </main>
    </div>
  );
}
