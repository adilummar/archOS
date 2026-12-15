"use client";

import { useEffect } from "react";
import { AlertTriangle, RefreshCw, ArrowLeft } from "lucide-react";
import { useRouter, useParams } from "next/navigation";

export default function ProjectDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const params = useParams<{ firmSlug: string }>();
  const firmSlug = params?.firmSlug || "abc";

  useEffect(() => {
    console.error("[ProjectDetailError] Route error boundary caught:", error);
  }, [error]);

  return (
    <div
      style={{
        position: "relative",
        minHeight: "100%",
        background: "#080808",
        color: "#FFFFFF",
        fontFamily: "var(--font-sans), 'Poppins', sans-serif",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "80px 24px",
      }}
    >
      <div
        className="pw-card"
        style={{
          maxWidth: 500,
          width: "100%",
          textAlign: "center",
          padding: "36px 28px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          background: "#141414",
          border: "1px solid #2B2B2B",
          borderRadius: 12,
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 12,
            background: "rgba(255, 107, 94, 0.1)",
            border: "1px solid rgba(255, 107, 94, 0.3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <AlertTriangle size={26} color="#FF6B5E" />
        </div>

        <h2 style={{ fontSize: 20, fontWeight: 500, margin: 0, color: "#FFFFFF" }}>
          Unable to Load Project
        </h2>

        <p style={{ fontSize: 13, color: "#CFCAC4", lineHeight: 1.5, margin: 0 }}>
          {error?.message || "An unexpected error occurred while rendering the project detail page."}
        </p>

        <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
          <button
            type="button"
            onClick={() => reset()}
            className="pw-add"
            style={{
              padding: "9px 18px",
              fontSize: 13,
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <RefreshCw size={14} /> Retry
          </button>
          <button
            type="button"
            onClick={() => router.push(`/${firmSlug}/projects`)}
            className="pw-fil"
            style={{
              padding: "9px 18px",
              fontSize: 13,
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <ArrowLeft size={14} /> Back to Projects
          </button>
        </div>
      </div>
    </div>
  );
}
