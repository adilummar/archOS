"use client";

/**
 * Task comments with @mentions, shown inside the task panel's Timeline card.
 * Type "@" to pick a person who can open the task; Ctrl/Cmd + Enter (or the Send button) posts.
 */
import React, { useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { Send } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";
import { useTaskComments, useAddTaskComment, useDeleteTaskComment, type TaskCommentItem } from "@/hooks/useTasks";
import { toast } from "@/lib/store/toast.store";

const MAX_LENGTH = 2000;

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Body text with each "@Name" of a stored mention highlighted. */
function CommentBody({ comment }: { comment: TaskCommentItem }) {
  const names = Array.from(new Set(comment.mentions.map((m) => m.name))).sort((a, b) => b.length - a.length);
  if (names.length === 0) return <>{comment.body}</>;
  const re = new RegExp(`(@(?:${names.map(escapeRegExp).join("|")}))`, "g");
  return (
    <>
      {comment.body.split(re).map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} style={{ color: "var(--color-accent)", fontWeight: 500 }}>{part}</span>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

export function TaskComments({ firmId, taskId }: { firmId: string; taskId: string }) {
  const { data, isLoading, isError } = useTaskComments(firmId, taskId);
  const addMut = useAddTaskComment(firmId, taskId);
  const deleteMut = useDeleteTaskComment(firmId, taskId);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const [query, setQuery] = useState<{ start: number; term: string } | null>(null);
  const [active, setActive] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);

  const mentionable = useMemo(() => data?.mentionable ?? [], [data]);
  const suggestions = useMemo(() => {
    if (!query) return [];
    const t = query.term.toLowerCase();
    return mentionable.filter((p) => p.name.toLowerCase().includes(t)).slice(0, 6);
  }, [query, mentionable]);

  const updateQuery = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const m = before.match(/(^|\s)@([^\s@]{0,30})$/);
    if (m) {
      setQuery({ start: caret - m[2].length - 1, term: m[2] });
      setActive(0);
    } else {
      setQuery(null);
    }
  };

  const pick = (person: { id: string; name: string }) => {
    if (!query) return;
    const caret = boxRef.current?.selectionStart ?? text.length;
    const next = text.slice(0, query.start) + `@${person.name} ` + text.slice(caret);
    setText(next);
    setPicked((cur) => (cur.some((p) => p.id === person.id) ? cur : [...cur, person]));
    setQuery(null);
    const pos = query.start + person.name.length + 2;
    requestAnimationFrame(() => {
      boxRef.current?.focus();
      boxRef.current?.setSelectionRange(pos, pos);
    });
  };

  const send = async () => {
    const body = text.trim();
    if (!body || addMut.isPending) return;
    if (body.length > MAX_LENGTH) {
      toast(`A comment can be at most ${MAX_LENGTH} characters`, "error");
      return;
    }
    // Only people whose "@Name" is still in the text count as mentioned.
    const mentionedUserIds = picked.filter((p) => body.includes(`@${p.name}`)).map((p) => p.id);
    try {
      await addMut.mutateAsync({ body, mentionedUserIds });
      setText("");
      setPicked([]);
      setQuery(null);
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Could not post the comment", "error");
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteMut.mutateAsync(id);
      setConfirmDelete(null);
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Could not delete the comment", "error");
    }
  };

  const comments = data?.comments ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {isError ? (
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Comments could not be loaded.</span>
      ) : isLoading ? (
        <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Loading comments…</span>
      ) : comments.length > 0 ? (
        <ol aria-label="Comments" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {comments.map((c) => (
            <li key={c.id} style={{ display: "flex", gap: 10 }}>
              <Avatar name={c.author.name} color={c.author.avatarColor ?? undefined} initials={c.author.avatarInitials ?? undefined} size="sm" />
              <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, flex: 1 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--color-text-primary)" }}>{c.author.name}</span>
                  <span style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{format(new Date(c.createdAt), "dd MMM yyyy, p")}</span>
                  {c.canDelete && confirmDelete !== c.id && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(c.id)}
                      style={{ marginLeft: "auto", background: "none", border: "none", padding: 0, fontSize: 11, color: "var(--color-text-muted)", cursor: "pointer" }}
                    >
                      Delete
                    </button>
                  )}
                  {confirmDelete === c.id && (
                    <span style={{ marginLeft: "auto", display: "flex", gap: 8, fontSize: 11 }}>
                      <button
                        type="button"
                        disabled={deleteMut.isPending}
                        onClick={() => remove(c.id)}
                        style={{ background: "none", border: "none", padding: 0, fontSize: 11, color: "#FF9A8F", cursor: "pointer", fontWeight: 600 }}
                      >
                        {deleteMut.isPending ? "Deleting…" : "Delete comment"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        style={{ background: "none", border: "none", padding: 0, fontSize: 11, color: "var(--color-text-muted)", cursor: "pointer" }}
                      >
                        Keep
                      </button>
                    </span>
                  )}
                </div>
                {c.deleted ? (
                  <span style={{ fontSize: 13, fontStyle: "italic", color: "var(--color-text-muted)" }}>Comment deleted</span>
                ) : (
                  <span style={{ fontSize: 13, lineHeight: 1.5, color: "var(--color-text-primary)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    <CommentBody comment={c} />
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : null}

      <div style={{ position: "relative" }}>
        <textarea
          ref={boxRef}
          aria-label="Write a comment"
          value={text}
          maxLength={MAX_LENGTH}
          rows={text.includes("\n") || text.length > 60 ? 3 : 1}
          placeholder="Write a comment or @mention…"
          onChange={(e) => {
            setText(e.target.value);
            updateQuery(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onClick={(e) => updateQuery(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
          onBlur={() => window.setTimeout(() => setQuery(null), 150)}
          onKeyDown={(e) => {
            if (query && suggestions.length > 0) {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % suggestions.length); return; }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + suggestions.length) % suggestions.length); return; }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(suggestions[active]); return; }
            }
            if (e.key === "Escape") {
              // Close the mention list or leave the box, never the whole panel.
              e.preventDefault();
              e.stopPropagation();
              if (query) setQuery(null);
              else e.currentTarget.blur();
              return;
            }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              send();
            }
          }}
          style={{ width: "100%", background: "var(--color-bg-input)", border: "1px solid var(--color-border)", borderRadius: 10, padding: "11px 44px 11px 12px", fontSize: 13, lineHeight: 1.45, color: "var(--color-text-primary)", resize: "vertical", outline: "none", fontFamily: "var(--font-body)" }}
        />
        <button
          type="button"
          aria-label="Send comment"
          title="Send (Ctrl + Enter)"
          disabled={!text.trim() || addMut.isPending}
          onClick={send}
          style={{ position: "absolute", right: 8, bottom: 9, width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 8, border: "none", background: text.trim() ? "var(--color-accent)" : "transparent", color: text.trim() ? "#fff" : "var(--color-text-muted)", cursor: text.trim() && !addMut.isPending ? "pointer" : "default" }}
        >
          <Send size={14} />
        </button>
        {query && suggestions.length > 0 && (
          <ul
            role="listbox"
            aria-label="People to mention"
            style={{ position: "absolute", left: 0, right: 0, bottom: "calc(100% + 6px)", zIndex: 5, listStyle: "none", margin: 0, padding: 4, background: "var(--color-bg-card)", border: "1px solid var(--color-border)", borderRadius: 10, boxShadow: "var(--shadow-card)" }}
          >
            {suggestions.map((p, i) => (
              <li
                key={p.id}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => { e.preventDefault(); pick(p); }}
                onMouseEnter={() => setActive(i)}
                style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 8px", borderRadius: 8, cursor: "pointer", background: i === active ? "var(--color-bg-input)" : "transparent" }}
              >
                <Avatar name={p.name} color={p.avatarColor ?? undefined} initials={p.avatarInitials ?? undefined} size="sm" />
                <span style={{ fontSize: 13, color: "var(--color-text-primary)" }}>{p.name}</span>
                <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--color-text-muted)" }}>{p.role.replace("_", " ")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {text.length > MAX_LENGTH - 200 && (
        <span style={{ fontSize: 11, color: "var(--color-text-muted)", alignSelf: "flex-end" }}>{text.length} / {MAX_LENGTH}</span>
      )}
    </div>
  );
}
