export type PaymentCodeRow = {
  so_doc_no: string;
  approval_code?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
};

const codeOf = (r: PaymentCodeRow): string => String(r.approval_code ?? '').trim();

export function approvalCodesByOrder(rows: ReadonlyArray<PaymentCodeRow>): Map<string, string> {
  const byDoc = new Map<string, PaymentCodeRow[]>();
  for (const r of rows) {
    if (!codeOf(r)) continue;
    const list = byDoc.get(r.so_doc_no) ?? [];
    list.push(r);
    byDoc.set(r.so_doc_no, list);
  }
  const out = new Map<string, string>();
  for (const [doc, list] of byDoc) {
    const ordered = [...list].sort((a, b) =>
      String(a.paid_at ?? '').localeCompare(String(b.paid_at ?? ''))
      || String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
    out.set(doc, ordered.map(codeOf).join(' + '));
  }
  return out;
}

export const APPROVAL_CODE_SEARCH_CAP = 500;

export function approvalCodeOrPart(docNos: ReadonlyArray<string>): string | null {
  const unique = [...new Set(docNos.map((d) => String(d ?? '').trim()).filter((d) => d !== ''))];
  if (unique.length === 0) return null;
  return `doc_no.in.(${unique.map((d) => `"${d.replace(/"/g, '')}"`).join(',')})`;
}
