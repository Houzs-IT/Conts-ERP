export function StockRemarkPill({ remark }: { remark: string | null | undefined }) {
  const value = (remark ?? "").trim();
  if (!value) return <span style={{ color: "var(--fg-muted)" }}>—</span>;
  const full = value === "READY";
  return (
    <span
      style={{
        fontFamily: "var(--font-sans)",
        fontSize: "var(--fs-11)",
        fontWeight: 700,
        background: full ? "var(--c-mint, #d4edda)" : "var(--badge-stock-remark-bg, rgba(232, 107, 58, 0.15))",
        color: full ? "var(--c-green, #1a7a3a)" : "var(--badge-stock-remark-fg, #964c28)",
        padding: "2px 10px",
        borderRadius: "var(--radius-pill, 999px)",
        letterSpacing: 0.5,
        border: "none",
        whiteSpace: "nowrap",
      }}
    >
      {value}
    </span>
  );
}

export function stockRemarkSortScore(remark: string | null | undefined): number {
  const value = (remark ?? "").trim();
  if (value === "READY") return 3000;
  if (value === "PARTIAL") return 2000;
  if (!value) return 0;
  return 1000 + value.length;
}

export function stockRemarkSortFn(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  return stockRemarkSortScore(b) - stockRemarkSortScore(a);
}

export function stockRemarkSearchValue(remark: string | null | undefined): string {
  return (remark ?? "").toLowerCase();
}

export function stockRemarkExportValue(remark: string | null | undefined): string {
  return (remark ?? "").trim();
}
