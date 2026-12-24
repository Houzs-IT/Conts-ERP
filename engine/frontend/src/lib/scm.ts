export const SCM = "/api/scm";

const CURRENCY_SYMBOL: Record<string, string> = {
  MYR: "RM",
  SGD: "S$",
  USD: "US$",
  RMB: "¥",
  CNY: "¥",
};

export function fmtAmt(centi: number | null | undefined): string {
  const raw = Number(centi ?? 0);
  const n = (Number.isFinite(raw) ? raw : 0) / 100;
  return n.toLocaleString("en-MY", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function fmtSen(centi: number | null | undefined, currency = "MYR"): string {
  const sym = CURRENCY_SYMBOL[currency] ?? `${currency} `;
  return `${sym}${fmtAmt(centi)}`;
}

export function isCancelledDocStatus(status: string | null | undefined): boolean {
  const s = (status ?? "").trim().toUpperCase();
  return s === "CANCELLED" || s === "CANCEL" || s === "VOID" || s === "VOIDED";
}

export function cancelledRowClass(status: string | null | undefined): string | undefined {
  return isCancelledDocStatus(status) ? "dt-row-cancelled" : undefined;
}

export function cancelledDocNoClass(status: string | null | undefined): string | undefined {
  return isCancelledDocStatus(status) ? "dt-cancel-strike" : undefined;
}

export function scmStatusClasses(status: string | null | undefined): string {
  switch ((status ?? "").toUpperCase()) {
    case "ACTIVE":
    case "POSTED":
    case "RECEIVED":
    case "COMPLETED":
    case "DELIVERED":
      return "bg-synced/15 text-synced border-synced/30";
    case "BLOCKED":
    case "CANCELLED":
    case "CANCEL":
      return "bg-err/10 text-err border-err/30";
    case "SUBMITTED":
    case "PARTIALLY_RECEIVED":
    case "PARTIALLY_PAID":
    case "DRAFT":
      return "bg-warning-bg text-warning-text border-warning-text/30";
    default:
      return "bg-surface-dim text-ink-muted border-border";
  }
}
