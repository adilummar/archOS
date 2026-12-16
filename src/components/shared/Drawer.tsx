"use client";
/**
 * Drawer — right-side slide, 440px, full-width mobile, ESC to close, backdrop closes.
 * Framer Motion: x: 440→0, 250ms ease-out.
 * Reduced motion: duration collapses to 0ms via CSS @media.
 */

import { useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Rendered right after the visible title (e.g. a code badge). */
  titleAdornment?: React.ReactNode;
  /** Accessible name for the dialog when no visible `title` is given. */
  ariaLabel?: string;
  /** Pinned region under the top bar that does not scroll with the body (e.g. title + tabs). */
  header?: React.ReactNode;
  /** Width in px. Defaults to 440. */
  width?: number;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Drawer({ open, onClose, title, titleAdornment, ariaLabel, header, width = 440, children, footer }: DrawerProps) {
  const shouldReduceMotion = useReducedMotion();
  const panelRef = useRef<HTMLElement | null>(null);
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  // ESC to close. A handler deeper in the tree (e.g. an inline input cancelling its own edit, or a nested
  // confirm dialog) calls preventDefault() on the event to claim the key; the drawer then stays open.
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !open || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[role="alertdialog"], [role="dialog"]:not([data-drawer-panel])')) return;
      onClose();
    },
    [open, onClose]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  // Focus management: move focus into the panel on open, restore it to the opener on close.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  // Keep Tab / Shift+Tab inside the panel while it is open (the backdrop makes the page behind inert visually).
  const handlePanelKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (items.length === 0) {
      e.preventDefault();
      panel.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Prevent body scroll when open without layout shifts from disappearing scrollbar
  useEffect(() => {
    if (open) {
      const originalOverflow = document.body.style.overflow;
      const originalPaddingRight = document.body.style.paddingRight;

      const rafId = requestAnimationFrame(() => {
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        if (scrollbarWidth > 0) {
          document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        document.body.style.overflow = "hidden";
      });

      return () => {
        cancelAnimationFrame(rafId);
        document.body.style.overflow = originalOverflow;
        document.body.style.paddingRight = originalPaddingRight;
      };
    }
  }, [open]);

  // Rendered at the end of <body> so no page stacking context (e.g. the main area under the sticky top bar)
  // can put the panel beneath other layers.
  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            key="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
            onClick={onClose}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0, 0, 0, 0.75)",
              backdropFilter: "blur(4px)",
              WebkitBackdropFilter: "blur(4px)",
              zIndex: 50,
              willChange: "opacity",
            }}
          />

          {/* Panel */}
          <motion.aside
            key="drawer-panel"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title ?? ariaLabel ?? "Details"}
            data-drawer-panel=""
            tabIndex={-1}
            onKeyDown={handlePanelKeyDown}
            initial={{ x: shouldReduceMotion ? 0 : width }}
            animate={{ x: 0 }}
            exit={{ x: shouldReduceMotion ? 0 : width }}
            transition={{
              duration: shouldReduceMotion ? 0 : 0.25,
              ease: [0.16, 1, 0.3, 1],
            }}
            style={{
              position: "fixed",
              top: 0,
              right: 0,
              bottom: 0,
              width: "min(100vw, " + width + "px)",
              transition: shouldReduceMotion ? undefined : "width 0.22s cubic-bezier(0.16, 1, 0.3, 1)",
              background: "var(--color-bg-elevated)",
              borderLeft: "1px solid #2B2B2B",
              boxShadow: "-12px 0 40px rgba(0, 0, 0, 0.7)",
              zIndex: 51,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              willChange: "transform",
              contain: "paint layout",
              transform: "translate3d(0, 0, 0)",
              outline: "none",
            }}
          >
            {/* Header — always rendered so there is always a visible close control (title-less drawers get a slim bar) */}
            {(
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: title !== undefined ? "16px 20px" : "8px 12px",
                  borderBottom: "1px solid #2B2B2B",
                  flexShrink: 0,
                }}
              >
                {title && (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <h2
                    style={{
                      fontSize: 16,
                      fontFamily: "var(--font-sans)",
                      fontWeight: 600,
                      color: "var(--color-text-primary)",
                      margin: 0,
                    }}
                  >
                    {title}
                  </h2>
                  {titleAdornment}
                  </div>
                )}
                <button
                  id="drawer-close"
                  onClick={onClose}
                  type="button"
                  aria-label="Close"
                  title="Close (Esc)"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 32,
                    height: 32,
                    borderRadius: "var(--radius-sm)",
                    background: "transparent",
                    border: "none",
                    color: "var(--color-text-muted)",
                    cursor: "pointer",
                    transition: "background var(--duration-fast), color var(--duration-fast)",
                    marginLeft: "auto",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--color-bg-card-hover)";
                    e.currentTarget.style.color = "var(--color-text-primary)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                    e.currentTarget.style.color = "var(--color-text-muted)";
                  }}
                >
                  <X size={16} strokeWidth={2} />
                </button>
              </div>
            )}

            {header && (
              <div style={{ flexShrink: 0, padding: "14px 20px 0", borderBottom: "1px solid #2B2B2B", background: "var(--color-bg-elevated)" }}>
                {header}
              </div>
            )}

            {/* Body — scrollable */}
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                padding: "20px",
              }}
            >
              {children}
            </div>

            {/* Footer — sticky / persistent */}
            {footer && (
              <div
                style={{
                  flexShrink: 0,
                  borderTop: "1px solid #2B2B2B",
                  background: "var(--color-bg-elevated)",
                  padding: "16px 20px",
                  paddingBottom: "max(16px, env(safe-area-inset-bottom))",
                  zIndex: 2,
                }}
              >
                {footer}
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}

function subscribeNoop(): () => void {
  return () => {};
}
