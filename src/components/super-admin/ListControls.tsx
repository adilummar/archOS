"use client";
import { useEffect, useState } from "react";
import { plainButton } from "@/components/super-admin/platform-ui";

/** A search box that waits for a pause in typing before it searches. */
export function SearchBox({ value, onSearch, placeholder }: { value: string; onSearch: (q: string) => void; placeholder: string }) {
  const [text, setText] = useState(value);
  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => onSearch(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text, value, onSearch]);
  return (
    <input
      type="search"
      value={text}
      onChange={(e) => setText(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="p-2 border border-border rounded bg-canvas text-primary w-full max-w-xs"
    />
  );
}

/** "Showing 26-50 of 83" with Previous and Next. */
export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between gap-3 mt-4 text-sm text-secondary m-wrap">
      <span>Showing {from}-{to} of {total}</span>
      <div className="flex gap-2">
        <button type="button" className={plainButton} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <button type="button" className={plainButton} disabled={page >= last} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}
