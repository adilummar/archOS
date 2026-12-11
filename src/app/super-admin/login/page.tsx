"use client";
import { useState } from "react";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useRouter } from "next/navigation";

export default function SuperAdminLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [codeStep, setCodeStep] = useState(false);
  const [code, setCode] = useState("");
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth/super-admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    
    if (res.ok) {
      const data = await res.json().catch(() => null);
      setError("");
      if (data?.twoStepRequired) {
        setPassword("");
        setCodeStep(true);
      } else {
        router.push("/super-admin");
      }
    } else {
      const data = await res.json().catch(() => null);
      setError(res.status === 429 && data?.error ? data.error : res.status >= 500 ? "Something went wrong. Please try again." : "Invalid credentials or inactive account");
    }
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth/super-admin/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });
    if (res.ok) return router.push("/super-admin");
    const data = await res.json().catch(() => null);
    setCode("");
    setError(data?.error ?? "Something went wrong. Please try again.");
    if (data?.restart) setCodeStep(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas font-sans">
      <form onSubmit={codeStep ? handleCode : handleLogin} className="w-full max-w-sm bg-surface p-8 rounded-lg shadow-sm border border-border flex flex-col gap-4">
        <div className="text-center mb-4">
          <h1 className="text-xl font-bold text-accent tracking-widest">PLATFORM ADMIN</h1>
        </div>
        {error && <div className="text-danger text-sm text-center bg-danger/10 p-2 rounded">{error}</div>}
        {codeStep ? (
          <label className="flex flex-col gap-1 text-xs text-muted font-medium">Code from your authenticator app, or a recovery code
            <input required autoFocus autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} className="p-2 border border-border rounded bg-canvas text-primary text-sm" />
          </label>
        ) : (<>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted font-medium">Email</label>
          <input type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} className="p-2 border border-border rounded bg-canvas text-primary" />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs text-muted font-medium">Password</label>
          <PasswordInput required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} className="p-2 border border-border rounded bg-canvas text-primary pr-10" />
        </div>
        </>)}
        <button type="submit" className="mt-4 w-full p-2 bg-accent text-white rounded font-medium hover:bg-accent-muted transition-colors">
          {codeStep ? "Continue" : "Sign In"}
        </button>
      </form>
    </div>
  );
}
