import type { KeyboardEvent } from "react";

/**
 * Props that make a clickable card or tile usable from the keyboard and by screen readers (audit DASH-01 / PROJ-03):
 * it takes focus, opens with Enter or Space, and has a name. Keys pressed on a control inside the card are left alone.
 */
export function activateProps(onActivate: () => void, label?: string) {
  return {
    role: "link" as const,
    tabIndex: 0,
    "aria-label": label,
    onClick: onActivate,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onActivate();
      }
    },
  };
}
