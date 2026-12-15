"use client";
import { useState } from "react";
import { useParams } from "next/navigation";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { passwordProblem } from "@/lib/password-policy";

/** Where a person with a temporary password lands after signing in. Nothing else works for them until this is done. */
export default function ChangePasswordPage() {
  const { firmSlug } = useParams<{ firmSlug: string }>();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(next) ?? (next !== again ? "The new passwords do not match" : null);
    if (problem) return setError(problem);
    setError("");
    setSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (res.ok) return window.location.assign(`/${firmSlug}/dashboard`);
      if (res.status === 401) return window.location.assign(`/${firmSlug}/login`);
      setError((await res.json().catch(() => null))?.error ?? "Something went wrong. Please try again.");
    } catch {
      setError("Network error. Please check your connection.");
    }
    setSaving(false);
  };

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.assign(`/${firmSlug}/login`);
  };

  const field = "p-2 border border-border rounded bg-canvas text-primary pr-10 w-full";
  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas text-primary font-sans p-4">
      <form onSubmit={submit} className="w-full max-w-sm bg-surface p-8 rounded-lg border border-border flex flex-col gap-4">
        <div>
          <h1 className="text-xl font-bold mb-2">Choose your own password</h1>
          <p className="text-muted text-sm">Your password was set by somebody else. Choose one that only you know to continue.</p>
        </div>
        {error && <div role="alert" className="text-danger text-sm bg-danger/10 p-2 rounded">{error}</div>}
        <label className="flex flex-col gap-1 text-xs text-muted font-medium">Password you were given
          <PasswordInput required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted font-medium">New password (at least 8 characters)
          <PasswordInput required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted font-medium">New password again
          <PasswordInput required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={field} />
        </label>
        <button type="submit" disabled={saving} className="mt-2 p-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors disabled:opacity-50">
          {saving ? "Saving..." : "Save and continue"}
        </button>
        <button type="button" onClick={signOut} className="text-sm text-muted hover:text-primary">Sign out</button>
      </form>
    </div>
  );
}
