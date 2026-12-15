"use client";
/**
 * Windowed (virtualised) vertical list for very long lists (perf audit B2.2).
 *
 * Only the rows near the viewport are rendered; the rest of the height is represented by two spacer paddings, so
 * the rendered rows stay in normal document flow (their own widths, min-widths, borders and hover behaviour are
 * untouched). Row heights are measured, not assumed, because Tasks rows vary between ~53 and ~83 px.
 *
 * The scroll container is the nearest ancestor marked `data-app-scroll` (the app shell's <main>). The list is not
 * at the top of that container (overview cards and filters sit above it), so its offset is passed as
 * `scrollMargin` and re-measured on every render. If no such ancestor exists the list falls back to rendering
 * everything, i.e. the previous behaviour.
 */

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export interface WindowedListProps<T> {
  items: readonly T[];
  getKey: (item: T, index: number) => string;
  /** First-paint height guess; the real height is measured once the row is rendered. */
  estimateSize: (item: T) => number;
  renderItem: (item: T, index: number) => ReactNode;
  overscan?: number;
}

type Mode = "pending" | "windowed" | "all";

export function WindowedList<T>({ items, getKey, estimateSize, renderItem, overscan = 12 }: WindowedListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [mode, setMode] = useState<Mode>("pending");
  const [scrollMargin, setScrollMargin] = useState(0);

  // Runs after every render ON PURPOSE (no dependency array): the list's offset inside the scroll container can change
  // whenever anything above it changes, and each setState below is guarded so it only re-renders when a value changed.
  /* eslint-disable react-hooks/exhaustive-deps */
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const root = el.closest("[data-app-scroll]") as HTMLElement | null;
    if (!root) {
      if (mode !== "all") setMode("all");
      return;
    }
    if (root !== scrollEl) setScrollEl(root);
    if (mode !== "windowed") setMode("windowed");
    const margin = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
    if (Math.abs(margin - scrollMargin) > 1) setScrollMargin(margin);
  });
  /* eslint-enable react-hooks/exhaustive-deps */

  const virtualizer = useVirtualizer({
    count: mode === "windowed" ? items.length : 0,
    getScrollElement: () => scrollEl,
    estimateSize: (index) => estimateSize(items[index]),
    getItemKey: (index) => getKey(items[index], index),
    overscan,
    scrollMargin,
  });

  if (mode === "all") {
    return <div ref={containerRef}>{items.map((item, i) => <div key={getKey(item, i)}>{renderItem(item, i)}</div>)}</div>;
  }

  const virtualItems = virtualizer.getVirtualItems();
  const first = virtualItems[0];
  const last = virtualItems[virtualItems.length - 1];
  const paddingTop = first ? Math.max(first.start - scrollMargin, 0) : 0;
  const paddingBottom = last ? Math.max(virtualizer.getTotalSize() - (last.end - scrollMargin), 0) : 0;

  return (
    <div ref={containerRef} style={{ paddingTop, paddingBottom }}>
      {virtualItems.map((vi) => (
        <div key={vi.key} data-index={vi.index} ref={virtualizer.measureElement}>
          {renderItem(items[vi.index], vi.index)}
        </div>
      ))}
    </div>
  );
}
