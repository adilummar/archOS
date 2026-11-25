"use client";
/**
 * Drawer — right-side slide, 440px, full-width mobile, ESC to close, backdrop closes.
 * Framer Motion: x: 440→0, 250ms ease-out.
 * Reduced motion: duration collapses to 0ms via CSS @media.
 */

import { useEffect, useCallback } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Width in px. Defaults to 440. */
  width?: number;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Drawer({ open, onClose, title, width = 440, children, footer }: DrawerProps) {
  const shouldReduceMotion = useReducedMotion();

  // ESC to close
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) onClose();
    },
    [open, onClose]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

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

  return (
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
              background: "#161616",
              borderLeft: "1px solid #2B2B2B",
              boxShadow: "-12px 0 40px rgba(0, 0, 0, 0.7)",
              zIndex: 51,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              willChange: "transform",
              contain: "paint layout",
              transform: "translate3d(0, 0, 0)",
            }}
          >
            {/* Header */}
            {(title !== undefined) && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "16px 20px",
                  borderBottom: "1px solid #2B2B2B",
                  flexShrink: 0,
                }}
              >
                {title && (
                  <h2
                    style={{
                      fontSize: 16,
                      fontFamily: "var(--font-sans)",
                      fontWeight: 600,
                      color: "#FFFFFF",
                      margin: 0,
                    }}
                  >
                    {title}
                  </h2>
                )}
                <button
                  id="drawer-close"
                  onClick={onClose}
                  aria-label="Close drawer"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 28,
                    height: 28,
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
                  background: "#161616",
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
    </AnimatePresence>
  );
}
