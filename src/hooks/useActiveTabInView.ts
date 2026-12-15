import { useEffect, useRef } from "react";

const ACTIVE_TAB = '.on, .staff-tab-active, [data-active="true"], [aria-selected="true"]';

/**
 * Keeps the selected tab visible in a tab strip that swipes sideways (phones): attach the ref to the strip and pass the
 * selected tab's id. Does nothing when the whole strip fits, which is the normal case on desktop.
 */
export function useActiveTabInView<T extends HTMLElement>(activeId: string) {
  const ref = useRef<T>(null);
  const shown = useRef<string | null>(null);
  // Checked after every render (the strip may mount late, behind a loading state) but moved once per selected tab,
  // so it never fights someone swiping the strip.
  useEffect(() => {
    const strip = ref.current;
    const tab = strip?.querySelector<HTMLElement>(ACTIVE_TAB);
    if (!strip || !tab || shown.current === activeId) return;
    shown.current = activeId;
    if (strip.scrollWidth <= strip.clientWidth) return;
    // Only the strip scrolls (scrollIntoView would also move the page).
    const left = tab.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
    strip.scrollTo({ left: left - (strip.clientWidth - tab.offsetWidth) / 2 });
  });
  return ref;
}
