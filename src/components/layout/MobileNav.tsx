"use client";
/**
 * Phone navigation drawer: the same destinations as the desktop rail (and its "Modules" menu) as a labelled list.
 * Sidebar decides which items a person may see and only mounts this while the drawer is open.
 */
import { useEffect, useRef } from "react";
import Link from "next/link";
import { X } from "lucide-react";

export interface MobileNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  href?: string;
  active?: boolean;
  onSelect?: () => void;
}

export function MobileNav({ firmName, main, modules, onClose }: {
  firmName: string; main: MobileNavItem[]; modules: MobileNavItem[]; onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);

  // Move focus into the drawer, return it to the menu button on close; Escape closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
    // Only on open / close: onClose is a new function on every render of the layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = (items: MobileNavItem[]) => (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 2 }}>
      {items.map((item) => (
        <li key={item.id}>
          {item.href ? (
            <Link href={item.href} aria-current={item.active ? "page" : undefined} onClick={onClose}>{item.icon}{item.label}</Link>
          ) : (
            <button type="button" onClick={() => { onClose(); item.onSelect?.(); }}>{item.icon}{item.label}</button>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <nav ref={panelRef} tabIndex={-1} aria-label="Main" className="m-nav" data-testid="mobile-nav" style={{ outline: "none" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "0 4px 10px 12px" }}>
        <span className="m-ellipsis" style={{ fontSize: 15, fontWeight: 600, color: "var(--color-text-primary)" }}>{firmName}</span>
        <button type="button" aria-label="Close menu" onClick={onClose}
          style={{ width: 44, height: 44, flex: "none", border: 0, background: "transparent", color: "#8C8C8C", display: "grid", placeItems: "center" }}>
          <X size={20} />
        </button>
      </div>
      {list(main)}
      {modules.length > 0 && (
        <>
          <div style={{ margin: "14px 12px 6px", fontSize: 12, color: "#8C8C8C" }}>Modules</div>
          {list(modules)}
        </>
      )}
    </nav>
  );
}
