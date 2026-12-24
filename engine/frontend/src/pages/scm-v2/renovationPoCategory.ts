import { mfgCategoryLabel } from "../../vendor/shared/product-categories";
import type { RenoDocInfo } from "../../vendor/scm/lib/renovation-doc-print";

export const RENO_PO_CATEGORY_REFUSAL = "A renovation purchase order holds one category";

const groupLabel = (code: string) => mfgCategoryLabel(code) || code;

const sentence = (po: string, itemCode: string, line: string) =>
  `${RENO_PO_CATEGORY_REFUSAL}: this PO is ${groupLabel(po)}, the line ${itemCode} is ${groupLabel(line)}. Raise a separate PO for ${groupLabel(line)}.`;

export function renoPoCategoryRefusal(e: unknown): string | null {
  const err = e as { message?: unknown; body?: unknown } | null;
  const texts: string[] = [];
  if (typeof err?.message === "string") texts.push(err.message);
  if (typeof err?.body === "string") {
    texts.push(err.body);
    try {
      const j = JSON.parse(err.body) as { reason?: unknown; message?: unknown; error?: unknown };
      for (const v of [j.reason, j.message, j.error]) if (typeof v === "string") texts.push(v);
    } catch { /* not JSON */ }
  }
  for (const t of texts) {
    const at = t.indexOf(RENO_PO_CATEGORY_REFUSAL);
    if (at < 0) continue;
    const raw = t.slice(at).replace(/["}\s]+$/, "").trim();
    const m = /this PO is (\S+), the line (.*?) is (\S+)\. Raise a separate PO/.exec(raw);
    return m ? sentence(m[1]!, m[2]!, m[3]!) : raw;
  }
  return null;
}

export interface RenoPoDraftLine { rid: string; itemId?: string; itemCode: string }

export function renoPoCategoryClashes(
  _info: RenoDocInfo | null,
  _lines: readonly RenoPoDraftLine[],
  _groupOfCode: (code: string) => string | null | undefined,
): Map<string, string> {
  return new Map<string, string>();
}
