"use client";
import { useState } from "react";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useRouter } from "next/navigation";
import { AuthCard, AuthError, authButtonStyle, authInputStyle, authLabelStyle } from "@/components/auth/AuthCard";

export default function SuperAdminLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [codeStep, setCodeStep] = useState(false);
  const [code, setCode] = useState("");
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (codeStep) return submitCode();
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

  const submitCode = async () => {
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
    <AuthCard title="Platform Admin" eyebrow="Arch OS">
      {error && <AuthError>{error}</AuthError>}
      <form onSubmit={handleLogin} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {codeStep ? (
          <div>
            <label htmlFor="code" style={authLabelStyle}>Code from your authenticator app, or a recovery code</label>
            <input id="code" required autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} style={authInputStyle} />
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="email" style={authLabelStyle}>Email</label>
              <input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} style={authInputStyle} />
            </div>
            <div>
              <label htmlFor="password" style={authLabelStyle}>Password</label>
              <PasswordInput id="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} style={{ ...authInputStyle, paddingRight: 40 }} />
            </div>
          </>
        )}
        <button type="submit" style={authButtonStyle(false)}>{codeStep ? "Continue" : "Sign in"}</button>
      </form>
    </AuthCard>
  );
}
