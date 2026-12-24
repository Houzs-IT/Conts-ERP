import { Link } from "react-router-dom";
import { showDeliveredQty, sourcePoTitle, StockAdjChip } from "./DocumentLinesExpansion";
import { type CoverageState, coveragePlaceholder } from "./coverage-state";
import { cn, formatDate } from "../lib/utils";
import { PO_CELL_MAX, poCellChips, type SoPoChipRow } from "../lib/soPoChips";

export type ReadySourceChip = {
  po: string | null;
  qty: number;
  kind: "po" | "adjustment";
};

export type SoLineSourceFields = {
  item_group?: string | null;
  item_code?: string | null;
  stock_status?: string | null;
  stock_state?: "stock" | "po" | "shortage" | null;
  stock_status_effective?: "READY" | "PARTIAL" | "PENDING" | null;
  coverage_po?: string | null;
  coverage_eta?: string | null;
  bound_source_pos?: string[];
  bound_source_etas?: Record<string, string>;
  shipped_source_pos?: string[];
  shipped_source_adj?: boolean;
  ready_source_pos?: ReadySourceChip[];
  delivered_qty?: number | null;
  remaining_qty?: number | null;
  non_selling_warehouse?: {
    code: string | null; name: string | null; type: string | null; notice: string;
  } | null;
};

export const isSystemServiceCode = (code: string | null | undefined): boolean => /^(SVC-|RENO-)/i.test(code ?? "");

export function soLineStockPill(l: SoLineSourceFields): { label: string; cls: string } | null {
  if ((l.item_group ?? "").toUpperCase().includes("SERVICE")) {
    if (isSystemServiceCode(l.item_code)) return { label: "READY", cls: "bg-synced-bg text-synced" };
    return l.stock_status === "READY"
      ? { label: "COMPLETED", cls: "bg-synced-bg text-synced" }
      : { label: "PENDING", cls: "bg-surface-dim text-ink-muted" };
  }
  const shipped = (l.delivered_qty ?? 0) > 0 && (l.remaining_qty ?? null) === 0;
  if (shipped) return { label: "DELIVERED", cls: "bg-surface-dim text-ink-muted" };
  const effective = l.stock_status_effective
    ?? (l.stock_state === "stock" || l.stock_status === "READY" ? "READY"
      : l.stock_status === "PARTIAL" ? "PARTIAL" : "PENDING");
  if (effective === "READY") return { label: "READY", cls: "bg-synced-bg text-synced" };
  if (effective === "PARTIAL") return { label: "PARTIAL", cls: "bg-warning-bg text-warning-text" };
  return { label: "PENDING", cls: "bg-surface-dim text-ink-muted" };
}

export function SoStockPill({ line }: { line: SoLineSourceFields }) {
  const stock = soLineStockPill(line);
  if (!stock) return <span className="text-[11px] text-ink-muted">—</span>;
  const ns = line.non_selling_warehouse ?? null;
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span
        className={
          "inline-block rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider " +
          stock.cls
        }
      >
        {stock.label}
      </span>
      {ns ? (
        <span
          className="text-[9px] font-semibold uppercase leading-tight tracking-wide text-warning-text"
          title={ns.notice}
        >
          {ns.code ?? ns.name ?? "Display"} — transfer to sell
        </span>
      ) : null}
    </span>
  );
}

const chipBase =
  "rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-docno text-[11px] font-semibold text-accent-ink";

const floatingChipBase =
  "rounded border border-dashed border-border px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary";

export function SoSourceChips({
  line,
  coverage,
}: {
  line: SoLineSourceFields;
  coverage: CoverageState;
}) {
  const boundPos = line.bound_source_pos ?? [];
  if (boundPos.length > 0) {
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        {boundPos.map((po) => (
          <span
            key={`b-${po}`}
            title={`${sourcePoTitle(po)} This order's purchase order for this line.`}
            className={chipBase}
          >
            {po}
            {line.bound_source_etas?.[po] && (line.remaining_qty ?? 1) > 0 ? ` · ETA ${formatDate(line.bound_source_etas[po])}` : ""}
          </span>
        ))}
        {line.shipped_source_adj && <StockAdjChip />}
      </span>
    );
  }

  const shippedPos = line.shipped_source_pos ?? [];
  const shippedSet = new Set(shippedPos);
  const fullyShipped = (line.delivered_qty ?? 0) > 0 && (line.remaining_qty ?? null) === 0;
  const readyChips = fullyShipped
    ? []
    : (line.ready_source_pos ?? []).filter((r) => !(r.po && shippedSet.has(r.po)));
  const readyPoChips = readyChips.filter((r) => r.kind === "po" && r.po);
  const anyAdj = Boolean(line.shipped_source_adj) || readyChips.some((r) => r.kind === "adjustment");
  const incomingPo = line.stock_state === "po" && line.coverage_po ? line.coverage_po : null;
  const showIncoming = incomingPo && !shippedSet.has(incomingPo) && !readyPoChips.some((r) => r.po === incomingPo);

  if (shippedPos.length === 0 && readyPoChips.length === 0 && !anyAdj && !incomingPo) {
    return coveragePlaceholder(coverage) ?? <span className="text-[11px] text-ink-muted">—</span>;
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {shippedPos.map((po) => (
        <span
          key={`s-${po}`}
          title={`${sourcePoTitle(po)} The delivered goods physically shipped from this PO's batch.`}
          className={chipBase}
        >
          {po}
        </span>
      ))}
      {readyPoChips.map((r) => (
        <span
          key={`r-${r.po}`}
          title={`${sourcePoTitle(r.po as string)} READY — a live FIFO projection of the batch the delivery would consume, recomputed on every view; the Delivery Order decides the actual batch.`}
          className={floatingChipBase}
        >
          {r.po}
          {showDeliveredQty(r.qty, readyPoChips.length + shippedPos.length) && (
            <span className="text-ink-muted">{` x${r.qty}`}</span>
          )}
        </span>
      ))}
      {anyAdj && <StockAdjChip />}
      {showIncoming && (
        <Link
          to={`/scm/purchase-orders?q=${encodeURIComponent(incomingPo ?? "")}`}
          onClick={(e) => e.stopPropagation()}
          title="Incoming — live MRP coverage for the un-arrived remainder, recomputed on every view; it moves as demand moves. Click to find this PO."
          className={cn(floatingChipBase, "whitespace-nowrap font-mono")}
        >
          {incomingPo}
          {line.coverage_eta ? ` · ETA ${formatDate(line.coverage_eta)}` : ""}
        </Link>
      )}
    </span>
  );
}

export function SoListPoCell({ row }: { row: SoPoChipRow }) {
  const { source, all } = poCellChips(row);
  if (all.length === 0 && !row.source_po_adj) return <span className="text-ink-muted">—</span>;
  const shown = all.slice(0, PO_CELL_MAX);
  const hidden = all.length - shown.length;
  const raisedTone =
    "rounded border border-border-subtle bg-surface-dim px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary";
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((n) => (source.includes(n) ? (
        <span
          key={n}
          title={`Source PO ${n} — the goods on this order come from this purchase order (shipped batch or READY allocation).`}
          className="rounded bg-primary-soft px-1.5 py-0.5 font-docno text-[11px] font-semibold text-primary-ink"
        >
          {n}
        </span>
      ) : (
        <span
          key={n}
          title={`Raised PO ${n} — this order's lines were converted into this purchase order. Procurement provenance: the goods have not been drawn from stock yet, so it is not (yet) a goods source.`}
          className={raisedTone}
        >
          {n}
        </span>
      )))}
      {hidden > 0 && (
        <span title={`All purchase orders on this sales order: ${all.join(", ")}`} className={raisedTone}>
          {`+${hidden}`}
        </span>
      )}
      {row.source_po_adj && <StockAdjChip />}
    </div>
  );
}

export default SoSourceChips;
