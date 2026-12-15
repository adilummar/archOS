"use client";
import { useEffect, useState } from "react";

interface Status { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }
type View = "idle" | "start" | "confirm" | "codes" | "disable";

const URL = "/api/v1/platform/settings/two-step";
const input = "p-2 border border-border rounded bg-canvas text-primary w-full";
const primary = "px-4 py-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors disabled:opacity-50";
const plain = "px-4 py-2 border border-border rounded font-medium text-primary hover:bg-canvas transition-colors";

export function TwoStepCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [view, setView] = useState<View>("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => fetch(URL).then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => setStatus(d.data)).catch(() => setError("Could not load the two-step login setting"));
  useEffect(() => { void load(); }, []);

  const go = (next: View) => { setView(next); setError(""); setPassword(""); setCode(""); };

  const send = async (body: object) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => null);
      if (res.ok) return d.data;
      setError(d?.error ?? "Something went wrong. Please try again.");
    } catch {
      setError("Network error. Please check your connection.");
    } finally {
      setBusy(false);
    }
    return null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (view === "start") {
      const d = await send({ action: "start", password });
      if (d) { setSetup(d); go("confirm"); }
    } else if (view === "confirm") {
      const d = await send({ action: "confirm", code });
      if (d) { setCodes(d.recoveryCodes); setSetup(null); go("codes"); void load(); }
    } else if (view === "disable") {
      const d = await send({ action: "disable", password, code });
      if (d) { go("idle"); void load(); }
    }
  };

  const passwordField = (
    <label className="flex flex-col gap-1 text-sm text-secondary font-medium">Your password
      <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
    </label>
  );
  const codeField = (label: string) => (
    <label className="flex flex-col gap-1 text-sm text-secondary font-medium">{label}
      <input required autoComplete="one-time-code" inputMode={view === "confirm" ? "numeric" : "text"} value={code} onChange={(e) => setCode(e.target.value)} className={input} />
    </label>
  );

  return (
    <div className="bg-surface border border-border p-6 rounded-lg shadow-sm mt-6">
      <h2 className="text-lg font-medium mb-4 pb-2 border-b border-border">Two-step login</h2>
      {error && <div role="alert" className="mb-4 p-3 bg-danger/10 text-danger rounded border border-danger/20 text-sm">{error}</div>}

      {view === "idle" && status && (
        <div className="flex flex-col gap-4 items-start">
          <p className="text-muted">
            {status.enabled
              ? <>Two-step login is <strong className="text-green-500">on</strong>. You have {status.recoveryCodesLeft} recovery code{status.recoveryCodesLeft === 1 ? "" : "s"} left.{status.recoveryCodesLeft < 3 && " Switch it off and on again to get new ones."}</>
              : <>Two-step login is <strong className="text-danger">off</strong>. With it on, signing in also needs a code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), so a stolen password is not enough.</>}
          </p>
          <button className={status.enabled ? plain : primary} onClick={() => go(status.enabled ? "disable" : "start")}>{status.enabled ? "Switch off" : "Set up"}</button>
        </div>
      )}

      {(view === "start" || view === "confirm" || view === "disable") && (
        <form onSubmit={submit} className="flex flex-col gap-4">
          {view === "start" && passwordField}
          {view === "confirm" && setup && (
            <>
              <p className="text-muted">In your authenticator app choose &quot;Enter a setup key&quot; and type this key (time-based). On a phone you can <a className="text-accent underline" href={setup.uri}>open the app directly</a>.</p>
              <code className="p-3 bg-canvas border border-border rounded text-primary text-base tracking-wider break-all select-all">{setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code>
              {codeField("6-digit code from the app")}
            </>
          )}
          {view === "disable" && <>{passwordField}{codeField("Code from the app, or a recovery code")}</>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={primary}>{busy ? "Please wait..." : view === "start" ? "Continue" : view === "confirm" ? "Switch on" : "Switch off"}</button>
            <button type="button" className={plain} onClick={() => { setSetup(null); go("idle"); }}>Cancel</button>
          </div>
        </form>
      )}

      {view === "codes" && (
        <div className="flex flex-col gap-4 items-start">
          <p className="text-primary"><strong>Two-step login is on.</strong> Save these recovery codes somewhere safe, not on your phone. Each works once if you lose the app. They are not shown again.</p>
          <div className="grid grid-cols-2 gap-x-8 gap-y-1 p-4 bg-canvas border border-border rounded font-mono text-primary select-all">
            {codes.map((c) => <span key={c}>{c}</span>)}
          </div>
          <button className={primary} onClick={() => { setCodes([]); go("idle"); }}>I have saved them</button>
        </div>
      )}
    </div>
  );
}
