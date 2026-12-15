/**
 * Route-level loading UI for every firm-portal page (perf audit B).
 * Shown instantly while a page's JS chunk / route segment resolves, so navigation gives immediate
 * feedback inside the persistent sidebar + topbar shell instead of a frozen previous screen.
 * Kept deliberately tiny and static (server component, no data).
 */
export default function Loading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading"
      style={{
        minHeight: "100%",
        background: "#080808",
        padding: "24px 32px 48px",
        maxWidth: 1400,
        margin: "0 auto",
        display: "flex",
        flexDirection: "column",
        gap: 20,
      }}
    >
      <div style={{ width: 180, height: 36, borderRadius: 8, background: "rgba(255,255,255,0.04)" }} />
      <div
        style={{
          background: "#141414",
          border: "1px solid rgba(255,255,255,0.06)",
          borderRadius: 10,
          overflow: "hidden",
        }}
      >
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} style={{ height: 52, borderBottom: "1px solid rgba(255,255,255,0.04)" }} />
        ))}
      </div>
    </div>
  );
}
