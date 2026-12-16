"use client";

/** Permanent banner for pages whose figures are sample data (mock stores, no database model yet). Not dismissible on purpose. */
export function SampleDataBanner() {
  return (
    <div
      role="note"
      data-testid="sample-data-banner"
      style={{
        margin: "12px 16px 0",
        padding: "10px 14px",
        borderRadius: 8,
        border: "1px solid var(--color-border-strong)",
        background: "rgba(255, 195, 138, 0.10)",
        color: "var(--color-status-high-text)",
        fontSize: 13,
        lineHeight: 1.4,
      }}
    >
      <strong>Sample data.</strong> This module is a preview: the figures and records on this page are not real firm data and are not saved to the database.
    </div>
  );
}
