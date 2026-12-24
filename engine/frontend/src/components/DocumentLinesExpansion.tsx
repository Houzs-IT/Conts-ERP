import { useState, type ReactNode } from "react";
import { type CoverageState, coveragePlaceholder } from "./coverage-state";
import { buildVariantSummary, fmtSen, orderLineIdentity } from "@2990s/shared";
import { ItemGroupPill } from "../vendor/scm/lib/category-badges";
import type { OriginAssignment } from "../vendor/scm/lib/flow-queries";
import { cn, formatDate } from "../lib/utils";

export type DocumentDrillLine = {
  itemGroup: string | null;
  code: string | null;
  description: string | null;
  description2: string | null;
  variants: Record<string, unknown> | null;
  qty: number;
  amountSen: number;
  assignedSos?: OriginAssignment[];
  sourceLinked?: boolean;
  provenance?: OriginAssignment[];
  sourcePos?: string[];
  sourceAdj?: boolean;
  deliveredDos?: Array<{ doNo: string; qty: number; soDocNo?: string | null }>;
};

export type DrillItemFields = {
  item_group?: string | null;
  item_code?: string | null;
  description?: string | null;
  material_name?: string | null;
  product_name?: string | null;
  description2?: string | null;
  variants?: Record<string, unknown> | null;
  qty?: number | null;
  received_qty?: number | null;
  qty_accepted?: number | null;
  qty_received?: number | null;
  qty_returned?: number | null;
  unit_price_sen?: number | null;
  line_total_sen?: number | null;
  total_sen?: number | null;
  amount_sen?: number | null;
};

const fmtRm = (centi: number): string => fmtSen(centi);

export type AssignmentTreatment = "anchored" | "provenance" | "floating";

export const assignmentTreatment = (a: OriginAssignment): AssignmentTreatment =>
  a.locked === false || a.source === "mrp"
    ? "floating"
    : a.source === "delivered"
      ? "anchored"
      : "provenance";

export const FLOATING_ASSIGNMENT_TITLE =
  "Floating — live MRP allocation, recomputed on every view. It moves as demand moves and can disappear.";

export const assignmentTitle = (a: OriginAssignment, sourceLinked?: boolean): string => {
  switch (assignmentTreatment(a)) {
    case "floating":
      return FLOATING_ASSIGNMENT_TITLE;
    case "anchored":
      return "Delivered — this line's goods shipped against this Sales Order (anchored history)";
    default:
      return sourceLinked === false
        ? "This Sales Order is an MRP allocation — no stored link on the purchase order line"
        : `Bought for ${a.soDocNo} — procurement provenance, not the live assignment.`;
  }
};

export const assignmentTone = (a: OriginAssignment): string => {
  switch (assignmentTreatment(a)) {
    case "floating":
      return "border border-dashed border-border text-ink-secondary";
    case "anchored":
      return "border border-border-subtle bg-surface-2 text-accent-ink";
    default:
      return "border border-border-subtle bg-surface-dim text-ink-secondary";
  }
};

export const provenanceExtras = (
  provenance: OriginAssignment[] | undefined | null,
  shownSoDocNos: Iterable<string>,
): OriginAssignment[] => {
  const seen = new Set(shownSoDocNos);
  return (provenance ?? [])
    .filter((p) => p.soDocNo && !seen.has(p.soDocNo))
    .map((p) => ({ ...p, locked: true, source: "linked" as const }));
};

/* A Source-PO chip is the batch_no the ledger stored, which is the source PO's
   `po_number` VERBATIM — nothing here adds, strips or normalises a prefix, and
   nothing may start to. Doc numbers are namespaced PER COMPANY
   (scm/lib/companyScope.ts `companyDocPrefix`): the base company HOUZS mints
   BARE numbers (`PO-2607-002`) and every other company prefixes with its code
   (`2990-PO-2607-002`). So the two forms are two namespaces that can BOTH hold
   the same tail — "unifying" them by stamping `2990-` on a bare number would
   name a DIFFERENT, possibly real, document on the batch→lot→COGS trail. Owner
   asked why the column looks inconsistent (2026-08-01); the honest answer is a
   tooltip, not a rewrite. */
export const sourcePoTitle = (poNo: string): string =>
  /^\d+-/.test(poNo)
    ? `Source purchase order ${poNo} — the "${poNo.split("-")[0]}-" prefix is the company that raised it.`
    : `Source purchase order ${poNo} — no company prefix, so it was raised under the base company (The Conts).`;

export function StockAdjChip() {
  return (
    <span
      title="Stock adjustment — these goods entered stock without a purchase order (free gift / cancel add-back). PO-less by design."
      className="rounded border border-border-subtle bg-surface-dim px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary"
    >
      STOCK ADJ
    </span>
  );
}

export const committedBatchTitle = (poNo: string): string =>
  `Committed batch — this line committed to incoming purchase order ${poNo} when the Delivery Order was created (hard from DO). The commitment is stored on the line; a PO cancelled or raised later cannot move it.`;

export function CommittedBatchCell({ poNo }: { poNo?: string | null }) {
  if (!poNo) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">
        Committed PO
      </span>
      <span
        title={committedBatchTitle(poNo)}
        className="rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-docno text-[11px] font-semibold text-accent-ink"
      >
        {poNo}
      </span>
    </span>
  );
}

export function StockTag() {
  return (
    <span
      title="Stock replenishment — no open Sales Order demand is assigned to this line. MRP will float-assign it automatically when matching demand appears."
      className="rounded border border-dashed border-border-subtle bg-surface-dim px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted"
    >
      STOCK
    </span>
  );
}

export function ChipOverflow({ chips, limit = 4 }: { chips: ReactNode[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  if (chips.length === 0) return <span className="text-[12px] text-ink-muted">—</span>;
  const shown = expanded ? chips : chips.slice(0, limit);
  const hidden = chips.length - shown.length;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {shown}
      {(hidden > 0 || expanded) && chips.length > limit && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          title={expanded ? "Collapse" : `Show all ${chips.length}`}
          className="rounded border border-dashed border-border px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary hover:border-accent hover:text-accent"
        >
          {expanded ? "less" : `+${hidden}`}
        </button>
      )}
    </span>
  );
}

export const showDeliveredQty = (qty: number, chipCount: number): boolean =>
  chipCount > 1 || qty > 1;

function buildGrid(opts: { assign: boolean; delivered: boolean; sourcePo: boolean; paired: boolean }): {
  cols: string;
  minW: number;
} {
  const cols = ["92px", "minmax(180px,1fr)", "56px", "104px"];
  let minW = 540;
  if (opts.paired) {
    cols.push("minmax(340px,1.4fr)");
    minW += 380;
  } else {
    if (opts.assign) { cols.push("minmax(150px,190px)", "120px"); minW += 300; }
    if (opts.delivered) { cols.push("minmax(150px,200px)"); minW += 200; }
  }
  if (opts.sourcePo) { cols.push("minmax(140px,190px)"); minW += 200; }
  return { cols: cols.join(" "), minW };
}

type PairedSoRow = {
  soDocNo: string;
  deliveryDate: string | null;
  assignment: OriginAssignment | null;
  dos: Array<{ doNo: string; qty: number }>;
};

export function buildPairedSoRows(
  assigned: OriginAssignment[],
  delivered: Array<{ doNo: string; qty: number; soDocNo?: string | null }>,
): PairedSoRow[] {
  const rows = new Map<string, PairedSoRow>();
  for (const a of assigned) {
    rows.set(a.soDocNo, { soDocNo: a.soDocNo, deliveryDate: a.deliveryDate ?? null, assignment: a, dos: [] });
  }
  const orphans: PairedSoRow[] = [];
  for (const d of delivered) {
    const key = d.soDocNo ?? "";
    const hit = key ? rows.get(key) : undefined;
    if (hit) {
      hit.dos.push({ doNo: d.doNo, qty: d.qty });
    } else {
      let orphan = orphans.find((o) => o.soDocNo === (key || "—"));
      if (!orphan) {
        orphan = { soDocNo: key || "—", deliveryDate: null, assignment: null, dos: [] };
        orphans.push(orphan);
      }
      orphan.dos.push({ doNo: d.doNo, qty: d.qty });
    }
  }
  return [...rows.values(), ...orphans];
}

const isAccessoryLine = (group: string | null | undefined): boolean =>
  String(group ?? "").trim().toLowerCase() === "accessory";

function AccessoryAssignmentSummary({
  assigned,
  delivered,
  coverage,
}: {
  assigned: OriginAssignment[];
  delivered: Array<{ doNo: string; qty: number; soDocNo?: string | null }>;
  coverage: CoverageState;
}) {
  const orders = new Set(assigned.map((a) => a.soDocNo)).size;
  const dos = new Set(delivered.map((d) => d.doNo)).size;
  if (orders === 0 && dos === 0) return coveragePlaceholder(coverage) ?? <StockTag />;
  return (
    <span
      className="text-[11px] leading-snug text-ink-secondary"
      title="Accessories are received in bulk and spread across many orders, so the per-order list is not shown here. The links themselves are intact — open Stock Movement for the document-by-document trail."
    >
      {orders > 0 && `${orders} order${orders === 1 ? "" : "s"}`}
      {orders > 0 && dos > 0 && " · "}
      {dos > 0 && `${dos} deliver${dos === 1 ? "y" : "ies"}`}
      <span className="block text-ink-muted">see Stock Movement</span>
    </span>
  );
}

function PairedSoCell({
  assigned,
  delivered,
  sourceLinked,
  provenance,
  coverage,
  onOpenSo,
  onOpenDo,
}: {
  assigned: OriginAssignment[];
  delivered: Array<{ doNo: string; qty: number; soDocNo?: string | null }>;
  coverage: CoverageState;
  sourceLinked?: boolean;
  provenance?: OriginAssignment[];
  onOpenSo?: (soDocNo: string) => void;
  onOpenDo?: (doNo: string) => void;
}) {
  const rows = buildPairedSoRows(assigned, delivered);
  const provExtra = provenanceExtras(provenance, rows.map((r) => r.soDocNo));
  if (rows.length === 0 && provExtra.length === 0) return coveragePlaceholder(coverage) ?? <StockTag />;
  const chipBase = "rounded px-1.5 py-0.5 font-docno text-[11px] font-semibold";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {rows.map((r) => {
        const a = r.assignment;
        const floating = a ? assignmentTreatment(a) === "floating" : false;
        const soTitle = !a
          ? "This Delivery Order's Sales Order is not among this line's assignments — shown so the shipment stays visible."
          : assignmentTitle(a, sourceLinked);
        const soTone = !a
          ? "border border-border-subtle bg-surface-2 text-accent-ink"
          : assignmentTone(a);
        const shipped = r.dos.length > 0;
        const doChipCount = r.dos.length;
        return (
          <div key={r.soDocNo} className="flex min-w-0 flex-wrap items-center gap-1.5">
            {onOpenSo && r.soDocNo !== "—" ? (
              <button
                type="button"
                title={soTitle}
                onClick={() => onOpenSo(r.soDocNo)}
                className={cn(chipBase, soTone, "hover:border-accent hover:text-accent")}
              >
                {r.soDocNo}
                {floating && <span className="text-ink-muted">{" ~"}</span>}
              </button>
            ) : (
              <span title={soTitle} className={cn(chipBase, soTone)}>
                {r.soDocNo}
                {floating && <span className="text-ink-muted">{" ~"}</span>}
              </span>
            )}
            <span className="whitespace-nowrap font-mono text-[10.5px] text-ink-muted">
              {r.deliveryDate ? formatDate(r.deliveryDate) : "—"}
            </span>
            {r.dos.map((d) => {
              const label = (
                <>
                  {d.doNo}
                  {showDeliveredQty(d.qty, doChipCount) && (
                    <span className="text-ink-muted">{` x${d.qty}`}</span>
                  )}
                </>
              );
              const doBase =
                "rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary";
              return onOpenDo ? (
                <button
                  type="button"
                  key={d.doNo}
                  title="The Delivery Order that shipped this line's goods for this Sales Order"
                  onClick={() => onOpenDo(d.doNo)}
                  className={cn(doBase, "hover:border-accent hover:text-accent")}
                >
                  {label}
                </button>
              ) : (
                <span key={d.doNo} className={doBase}>
                  {label}
                </span>
              );
            })}
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider",
                shipped ? "bg-synced-bg text-synced" : "bg-surface-dim text-ink-muted",
              )}
              title={shipped
                ? "Delivered — at least one Delivery Order has shipped this line's goods for this Sales Order"
                : "Pending — assigned, nothing shipped for this Sales Order yet (delivery date shown)"}
            >
              {shipped ? "DELIVERED" : "PENDING"}
            </span>
          </div>
        );
      })}
      {provExtra.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {provExtra.map((a) => (
            <span key={a.soDocNo} className="inline-flex items-center gap-1.5">
              {onOpenSo ? (
                <button
                  type="button"
                  title={assignmentTitle(a)}
                  onClick={() => onOpenSo(a.soDocNo)}
                  className={cn(chipBase, assignmentTone(a), "hover:border-accent hover:text-accent")}
                >
                  {a.soDocNo}
                </button>
              ) : (
                <span title={assignmentTitle(a)} className={cn(chipBase, assignmentTone(a))}>
                  {a.soDocNo}
                </span>
              )}
              <span className="whitespace-nowrap font-mono text-[10.5px] text-ink-muted">
                {a.deliveryDate ? formatDate(a.deliveryDate) : "—"}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function DocumentLinesExpansion({
  isLoading,
  coverage,
  isError,
  errorMessage,
  lines,
  emptyLabel = "No lines on this document.",
  showAssignment = false,
  showDelivered = false,
  showSourcePo = false,
  onOpenSo,
  onOpenDo,
}: {
  isLoading: boolean;
  coverage: CoverageState;
  isError?: boolean;
  errorMessage?: string | null;
  lines: DocumentDrillLine[];
  emptyLabel?: string;
  showAssignment?: boolean;
  showDelivered?: boolean;
  showSourcePo?: boolean;
  onOpenSo?: (soDocNo: string) => void;
  onOpenDo?: (doNo: string) => void;
}) {
  const paired = showAssignment && showDelivered;
  const { cols: gridCols, minW: minWpx } = buildGrid({
    assign: showAssignment,
    delivered: showDelivered,
    sourcePo: showSourcePo,
    paired,
  });
  const gridStyle = { gridTemplateColumns: gridCols } as const;
  if (isLoading) {
    return (
      <div className="py-4 text-center text-[12px] text-ink-muted">
        Loading lines…
      </div>
    );
  }
  if (isError) {
    return (
      <div className="py-4 text-center text-[12px] text-err">
        {errorMessage || "Failed to load lines."}
      </div>
    );
  }
  if (lines.length === 0) {
    return (
      <div className="py-4 text-center text-[12px] text-ink-muted">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-surface">
      <div style={{ minWidth: `${minWpx}px` }}>
        <div
          style={gridStyle}
          className={cn("grid items-start gap-y-2 border-b border-border-subtle bg-surface-2 px-4 py-2 font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted", paired ? "gap-x-6" : "gap-x-2")}
        >
          <span>Group</span>
          <span>Item</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Amount</span>
          {paired && <span>Assigned SO · Delivery Date · Delivered · Status</span>}
          {!paired && showAssignment && <span>Assigned SO</span>}
          {!paired && showAssignment && <span>SO Delivery Date</span>}
          {!paired && showDelivered && <span>Delivered</span>}
          {showSourcePo && <span>Source PO</span>}
        </div>
        {lines.map((l, i) => {
          const { primary, secondary } = orderLineIdentity({
            code: l.code ?? undefined,
            description: l.description ?? undefined,
            variant:
              buildVariantSummary(l.itemGroup ?? "others", l.variants ?? null) ||
              (l.description2 ?? ""),
          });
          const assigned = l.assignedSos ?? [];
          const delivered = l.deliveredDos ?? [];
          const sourcePos = l.sourcePos ?? [];
          const provExtra = provenanceExtras(l.provenance, assigned.map((a) => a.soDocNo));
          const accessory = isAccessoryLine(l.itemGroup);
          return (
            <div
              key={i}
              style={gridStyle}
              className={cn("grid items-start gap-y-2 border-b border-border-subtle px-4 py-2.5 last:border-b-0", paired ? "gap-x-6" : "gap-x-2")}
            >
              <span>
                <ItemGroupPill group={l.itemGroup} />
              </span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-ink">
                  {primary || "—"}
                </div>
                {secondary && (
                  <div className="mt-0.5 text-[11px] leading-snug text-ink-secondary">
                    {secondary}
                  </div>
                )}
              </div>
              <span className="text-right font-money text-[12px] text-ink-secondary">
                {l.qty}
              </span>
              <span className="text-right font-money text-[12px] font-semibold text-ink">
                {fmtRm(l.amountSen)}
              </span>
              {paired && (
                accessory
                  ? <AccessoryAssignmentSummary assigned={assigned} delivered={delivered} coverage={coverage} />
                  : (
                    <PairedSoCell
                      assigned={assigned}
                      delivered={delivered}
                      sourceLinked={l.sourceLinked}
                      provenance={l.provenance}
                      coverage={coverage}
                      onOpenSo={onOpenSo}
                      onOpenDo={onOpenDo}
                    />
                  )
              )}
              {!paired && showAssignment && accessory && (
                <AccessoryAssignmentSummary assigned={assigned} delivered={delivered} coverage={coverage} />
              )}
              {!paired && showAssignment && !accessory && (
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex min-w-0 flex-wrap gap-1">
                  {assigned.length > 0 ? (
                    assigned.map((a) => {
                      const floating = assignmentTreatment(a) === "floating";
                      const title = assignmentTitle(a, l.sourceLinked);
                      const base =
                        "rounded px-1.5 py-0.5 font-docno text-[11px] font-semibold";
                      const tone = assignmentTone(a);
                      return onOpenSo ? (
                        <button
                          type="button"
                          key={a.soDocNo}
                          title={title}
                          onClick={() => onOpenSo(a.soDocNo)}
                          className={cn(base, tone, "hover:border-accent hover:text-accent")}
                        >
                          {a.soDocNo}
                          {floating && <span className="text-ink-muted">{" ~"}</span>}
                        </button>
                      ) : (
                        <span key={a.soDocNo} title={title} className={cn(base, tone)}>
                          {a.soDocNo}
                          {floating && <span className="text-ink-muted">{" ~"}</span>}
                        </span>
                      );
                    })
                  ) : provExtra.length === 0 ? (
                    coveragePlaceholder(coverage) ?? <StockTag />
                  ) : null}
                  {provExtra.map((a) => {
                    const base = "rounded px-1.5 py-0.5 font-docno text-[11px] font-semibold";
                    return onOpenSo ? (
                      <button
                        type="button"
                        key={`prov-${a.soDocNo}`}
                        title={assignmentTitle(a)}
                        onClick={() => onOpenSo(a.soDocNo)}
                        className={cn(base, assignmentTone(a), "hover:border-accent hover:text-accent")}
                      >
                        {a.soDocNo}
                      </button>
                    ) : (
                      <span key={`prov-${a.soDocNo}`} title={assignmentTitle(a)} className={cn(base, assignmentTone(a))}>
                        {a.soDocNo}
                      </span>
                    );
                  })}
                  </span>
                </span>
              )}
              {!paired && showAssignment && (
                <span className="flex min-w-0 flex-col gap-0.5">
                  {accessory ? (
                    <span className="text-[11px] text-ink-muted">—</span>
                  ) : assigned.length > 0 ? (
                    assigned.map((a) => (
                      <span
                        key={a.soDocNo}
                        className="whitespace-nowrap font-mono text-[11px] text-ink-secondary"
                      >
                        {a.deliveryDate ? formatDate(a.deliveryDate) : "—"}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-ink-muted">—</span>
                  )}
                </span>
              )}
              {!paired && showDelivered && accessory && (
                <span className="text-[11px] text-ink-secondary">
                  {new Set(delivered.map((d) => d.doNo)).size || "—"}
                </span>
              )}
              {!paired && showDelivered && !accessory && (
                <span className="flex min-w-0 flex-wrap items-center gap-1">
                  {delivered.length > 0 ? (
                    delivered.map((d) => {
                      const base =
                        "rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary";
                      const label = (
                        <>
                          {d.doNo}
                          {showDeliveredQty(d.qty, delivered.length) && (
                            <span className="text-ink-muted">{` x${d.qty}`}</span>
                          )}
                        </>
                      );
                      return onOpenDo ? (
                        <button
                          type="button"
                          key={d.doNo}
                          onClick={() => onOpenDo(d.doNo)}
                          className={cn(base, "hover:border-accent hover:text-accent")}
                        >
                          {label}
                        </button>
                      ) : (
                        <span key={d.doNo} className={base}>
                          {label}
                        </span>
                      );
                    })
                  ) : (
                    <span className="text-[11px] text-ink-muted">—</span>
                  )}
                </span>
              )}
              {showSourcePo && (
                <span className="flex min-w-0 flex-wrap items-center gap-1">
                  {sourcePos.length > 0 || l.sourceAdj ? (
                    <>
                      {sourcePos.map((po) => (
                        <span
                          key={po}
                          title={sourcePoTitle(po)}
                          className="rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-docno text-[11px] font-semibold text-accent-ink"
                        >
                          {po}
                        </span>
                      ))}
                      {l.sourceAdj && <StockAdjChip />}
                    </>
                  ) : (
                    <span className="text-[11px] text-ink-muted">—</span>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AssignedSoCell({
  assignments,
  sourceLinked,
  provenance,
  onOpenSo,
  emptyMeans = "dash",
}: {
  assignments: OriginAssignment[] | undefined | null;
  sourceLinked?: boolean;
  provenance?: OriginAssignment[] | null;
  onOpenSo?: (soDocNo: string) => void;
  emptyMeans?: "dash" | "stock";
}) {
  const list = assignments ?? [];
  const provExtra = provenanceExtras(provenance, list.map((a) => a.soDocNo));
  if (list.length === 0 && provExtra.length === 0) {
    return emptyMeans === "stock" ? <StockTag /> : <span className="text-[12px] text-ink-muted">—</span>;
  }
  const base = "rounded px-1.5 py-0.5 font-docno text-[11px] font-semibold";
  const chipOf = (a: OriginAssignment, provSlot: boolean) => {
    const label = (
      <>
        {a.soDocNo}
        {assignmentTreatment(a) === "floating" && <span className="text-ink-muted">{" ~"}</span>}
      </>
    );
    const title = provSlot ? assignmentTitle(a) : assignmentTitle(a, sourceLinked);
    return (
      <span key={`${provSlot ? "prov-" : ""}${a.soDocNo}`} className="inline-flex items-center gap-1">
        {onOpenSo ? (
          <button
            type="button"
            title={title}
            onClick={(e) => {
              e.stopPropagation();
              onOpenSo(a.soDocNo);
            }}
            className={cn(base, assignmentTone(a), "hover:border-accent hover:text-accent")}
          >
            {label}
          </button>
        ) : (
          <span title={title} className={cn(base, assignmentTone(a))}>
            {label}
          </span>
        )}
        {a.deliveryDate && (
          <span className="whitespace-nowrap font-mono text-[10.5px] text-ink-muted">
            {formatDate(a.deliveryDate)}
          </span>
        )}
      </span>
    );
  };
  const chips = [...list.map((a) => chipOf(a, false)), ...provExtra.map((a) => chipOf(a, true))];
  return <ChipOverflow chips={chips} />;
}

export function DeliveredCell({
  dos,
  onOpenDo,
}: {
  dos: Array<{ doNo: string; qty: number }> | undefined | null;
  onOpenDo?: (doNo: string) => void;
}) {
  const list = dos ?? [];
  if (list.length === 0) return <span className="text-[12px] text-ink-muted">—</span>;
  const base =
    "rounded border border-border-subtle bg-surface-2 px-1.5 py-0.5 font-docno text-[11px] font-semibold text-ink-secondary";
  const chips = list.map((d) => {
    const label = (
      <>
        {d.doNo}
        {showDeliveredQty(d.qty, list.length) && (
          <span className="text-ink-muted">{` x${d.qty}`}</span>
        )}
      </>
    );
    return onOpenDo ? (
      <button
        type="button"
        key={d.doNo}
        title="A Delivery Order that shipped this document's goods"
        onClick={(e) => {
          e.stopPropagation();
          onOpenDo(d.doNo);
        }}
        className={cn(base, "hover:border-accent hover:text-accent")}
      >
        {label}
      </button>
    ) : (
      <span key={d.doNo} className={base}>
        {label}
      </span>
    );
  });
  return <ChipOverflow chips={chips} />;
}

export default DocumentLinesExpansion;
