import { statusLabel } from "../../vendor/scm/lib/status-pill";

export type DoStatusTone = "success" | "warning" | "error" | "neutral";

const DONE = new Set(["SIGNED", "DELIVERED"]);

export function doStatusWords(
  status: string | null | undefined,
  lifecycle?: string | null,
): { label: string; tone: DoStatusTone; delivered: boolean } {
  const s = String(status ?? "").trim().toUpperCase();
  if (s === "CANCELLED") return { label: statusLabel("do", s), tone: "error", delivered: false };
  if (s === "DRAFT") return { label: statusLabel("do", s), tone: "warning", delivered: false };
  if (lifecycle === "returned") return { label: "Returned", tone: "error", delivered: true };
  if (lifecycle === "invoiced" || s === "INVOICED") return { label: "Invoiced", tone: "success", delivered: true };
  if (DONE.has(s)) return { label: statusLabel("do", s), tone: "success", delivered: s === "DELIVERED" };
  return { label: statusLabel("do", s), tone: "warning", delivered: false };
}

export function doDeliveredDay(h: { customer_delivered_date?: string | null; delivered_at?: string | null }): string | null {
  if (h.customer_delivered_date) return String(h.customer_delivered_date).slice(0, 10);
  if (!h.delivered_at) return null;
  return new Date(new Date(h.delivered_at).getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}
