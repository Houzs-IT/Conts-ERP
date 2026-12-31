// Conts only (not part of Houzs's code): a supplier's revised quotation or invoice, seen from the Purchase orders pages
// (finance, 31 Dec 2026). The reviewer changes the PO here as always; the banner says what the PO must come to and goes
// back to the review on My claims, and what was changed since the document came is listed. Engine:
// conts/request-revision-pos.ts.
import { useQuery } from "@tanstack/react-query";
import { Button } from "../components/Button";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import { fmtDate, fmtSenPlain } from "../vendor/shared/format";
import { CONTS_EMBEDDED, openInPropertyOs } from "./embed";

export type PoRevised = {
  id: string; requestNo: string; kind: "QUOTATION" | "INVOICE"; waiting: boolean; oldTotalSen: number; newTotalSen: number; poIds: string[];
  changes: { name: string; beforeSen: number; nowSen: number }[]; wasTotalSen: number | null; nowTotalSen: number | null; reviewedBy: string | null; reviewedAt: string | null; sentAt: string;
};
const read = (poId?: string) => authedFetch<{ documents: PoRevised[] }>(`/mfg-purchase-orders/revised-documents${poId ? `?poId=${encodeURIComponent(poId)}` : ""}`);
const word = (d: PoRevised) => (d.kind === "INVOICE" ? "invoice" : "quotation");
const rm = (sen: number) => `RM ${fmtSenPlain(sen)}`;

/** The list's mark on a PO a revised document waits for. */
export function RevisedMark({ poId }: { poId: string }) {
  const q = useQuery({ queryKey: ["po-revised-documents"], queryFn: () => read(), staleTime: 60_000 });
  const d = (q.data?.documents ?? []).find((x) => x.poIds.includes(poId));
  return d ? <span className="mt-0.5 block text-[11px] font-semibold text-warning-text">Revised {word(d)} waiting</span> : null;
}

/** On a PO's page, over its lines. `version` changes when the PO is saved, so its changes are read again. */
export function PoRevisedDocument({ poId, received, version }: { poId: string; received: boolean; version?: string | number | null }) {
  const q = useQuery({ queryKey: ["po-revised-documents", poId, version ?? null], queryFn: () => read(poId) });
  const docs = q.data?.documents ?? [];
  const waiting = docs.find((d) => d.waiting);
  const shown = docs.filter((d) => d.changes.length > 0 && (d.waiting || d === docs.find((x) => !x.waiting)));
  if (!waiting && shown.length === 0) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 12 }}>
      {waiting && (
        <div role="status" className="rounded-lg bg-warning-bg px-3 py-2 text-sm text-warning-text" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ flex: "1 1 260px" }}>Revised {word(waiting)} waiting for this job ({waiting.requestNo}): <strong>{rm(waiting.newTotalSen)}</strong> (was {rm(waiting.oldTotalSen)}).
            {received && waiting.newTotalSen > waiting.oldTotalSen && " Goods are received, so this PO is locked. For the extra, issue a new PO."}</span>
          {CONTS_EMBEDDED && <Button className="h-8" variant="secondary" onClick={() => openInPropertyOs(`/supply/my-claims?review=${waiting.id}`)}>Back to the review</Button>}
        </div>
      )}
      {shown.map((d) => (
        <section key={d.id} className="rounded-lg border border-border bg-surface p-3 text-sm" aria-label="What changed">
          <strong>What changed</strong>
          <span className="block text-xs text-ink-muted">Since the revised {word(d)} of {d.requestNo} came on {fmtDate(d.sentAt)}{d.reviewedBy ? `. Reviewed by ${d.reviewedBy}, ${fmtDate(d.reviewedAt)}` : ""}</span>
          <div style={{ overflowX: "auto", marginTop: 8 }}><table className="w-full"><thead><tr className="text-left text-xs text-ink-muted"><th>Item</th><th style={{ textAlign: "right" }}>Before</th><th style={{ textAlign: "right" }}>Now</th></tr></thead>
            <tbody>
              {d.changes.map((x, i) => <tr key={`${x.name}${i}`} className="border-t border-border"><td>{x.name}</td><td style={{ textAlign: "right" }}>{rm(x.beforeSen)}</td><td style={{ textAlign: "right" }}>{rm(x.nowSen)}</td></tr>)}
              {d.wasTotalSen != null && d.nowTotalSen != null && <tr className="border-t border-border font-semibold"><td>PO total</td><td style={{ textAlign: "right" }}>{rm(d.wasTotalSen)}</td><td style={{ textAlign: "right" }}>{rm(d.nowTotalSen)}</td></tr>}
            </tbody></table></div>
        </section>
      ))}
    </div>
  );
}
