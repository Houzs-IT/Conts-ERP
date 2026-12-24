import type { CSSProperties } from "react";
import { formatDate } from "../lib/utils";

const rowStyle: CSSProperties = {
  flexBasis: "100%", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 4,
};
const eyebrowStyle: CSSProperties = {
  fontSize: 9.5, fontWeight: 700, letterSpacing: ".3px", textTransform: "uppercase", color: "#9aa093",
};
const solidChip: CSSProperties = {
  fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: "#0c3f39",
  background: "#eef3f1", border: "1px solid #d7e2de", borderRadius: 5, padding: "1px 6px",
};
const mutedChip: CSSProperties = {
  fontFamily: "monospace", fontSize: 11, fontWeight: 700, color: "#5c6357",
  background: "#f4f6f3", border: "1px solid #d9ded4", borderRadius: 5, padding: "1px 6px",
};
const floatingChip: CSSProperties = {
  ...mutedChip, background: "transparent", border: "1px dashed #b6c6c0",
};

export function soStockPillMobile(l: {
  item_group?: string | null;
  stock_status?: string | null;
  stock_state?: string | null;
  stock_status_effective?: string | null;
  delivered_qty?: number | null;
  remaining_qty?: number | null;
}): { label: string; fg: string; bg: string; bd: string } | null {
  if ((l.item_group ?? "").toUpperCase().includes("SERVICE"))
    return { label: "READY", fg: "var(--badge-stock-ready-fg, #16695f)", bg: "var(--badge-stock-ready-bg, #e1efed)", bd: "var(--badge-stock-ready-line, #b9d8d2)" };
  const shipped = (l.delivered_qty ?? 0) > 0 && (l.remaining_qty ?? null) === 0;
  if (shipped) return { label: "DELIVERED", fg: "var(--badge-stock-neutral-fg, #5c6357)", bg: "var(--badge-stock-neutral-bg, #f4f6f3)", bd: "var(--badge-stock-neutral-line, #d9ded4)" };
  const effective = (l.stock_status_effective ?? "").toUpperCase()
    || (l.stock_state === "stock" || (l.stock_status ?? "").toUpperCase() === "READY" ? "READY"
      : (l.stock_status ?? "").toUpperCase() === "PARTIAL" ? "PARTIAL" : "PENDING");
  if (effective === "READY")
    return { label: "READY", fg: "var(--badge-stock-ready-fg, #16695f)", bg: "var(--badge-stock-ready-bg, #e1efed)", bd: "var(--badge-stock-ready-line, #b9d8d2)" };
  if (effective === "PARTIAL")
    return { label: "PARTIAL", fg: "var(--badge-stock-partial-fg, #8a6116)", bg: "var(--badge-stock-partial-bg, rgba(212,151,40,0.12))", bd: "var(--badge-stock-partial-line, rgba(212,151,40,0.45))" };
  return { label: "PENDING", fg: "var(--badge-stock-neutral-fg, #5c6357)", bg: "var(--badge-stock-neutral-bg, #f4f6f3)", bd: "var(--badge-stock-neutral-line, #d9ded4)" };
}

export function NonSellingWarehouseNoteMobile({
  note,
}: {
  note?: { code: string | null; name: string | null; type: string | null; notice: string } | null;
}) {
  if (!note) return null;
  return (
    <div
      style={{
        marginTop: 4, padding: "4px 7px", borderRadius: 6,
        background: "var(--badge-stock-note-bg, rgba(212,151,40,0.10))", border: "1px solid var(--badge-stock-note-line, rgba(212,151,40,0.35))",
        color: "var(--badge-stock-note-fg, #8a6116)", fontSize: 10.5, lineHeight: 1.35, overflowWrap: "anywhere",
      }}
    >
      <span style={{ fontWeight: 800, letterSpacing: ".3px", textTransform: "uppercase" }}>
        {note.code ?? note.name ?? "Display"}
      </span>
      {" — "}
      {note.notice}
    </div>
  );
}

export function StockAdjChipMobile() {
  return (
    <span
      style={mutedChip}
      title="Stock adjustment — these goods entered stock without a purchase order (free gift / cancel add-back). PO-less by design."
    >
      STOCK ADJ
    </span>
  );
}

export function SourcePosRowMobile({
  pos,
  adj,
  ready,
  raised,
  label = "Source PO",
  incoming = null,
  showEmpty = false,
}: {
  pos: string[];
  adj?: boolean;
  ready?: Array<{ po: string | null; qty: number; kind: "po" | "adjustment" }>;
  raised?: string[];
  label?: string;
  incoming?: { po: string; eta: string | null } | null;
  showEmpty?: boolean;
}) {
  const readyPo = (ready ?? []).filter((r) => r.kind === "po" && r.po && !pos.includes(r.po));
  const raisedPo = (raised ?? []).filter((n) => n && !pos.includes(n) && !readyPo.some((r) => r.po === n));
  const anyAdj = Boolean(adj) || (ready ?? []).some((r) => r.kind === "adjustment");
  if (pos.length === 0 && readyPo.length === 0 && raisedPo.length === 0 && !anyAdj && !incoming) {
    if (!showEmpty) return null;
    return (
      <div style={rowStyle}>
        <span style={eyebrowStyle}>{label}</span>
        <span style={{ fontSize: 11, color: "#9aa093" }}>—</span>
      </div>
    );
  }
  const chipCount = pos.length + readyPo.length;
  return (
    <div style={rowStyle}>
      <span style={eyebrowStyle}>{label}</span>
      {pos.map((po) => (
        <span key={`s-${po}`} style={solidChip} title="The shipped goods physically came from this purchase order's batch.">
          {po}
        </span>
      ))}
      {readyPo.map((r) => (
        <span
          key={`r-${r.po}`}
          style={floatingChip}
          title="READY — a live FIFO projection of the batch the delivery would consume, recomputed on every view; the Delivery Order decides the actual batch."
        >
          {r.po}
          {(chipCount > 1 || r.qty > 1) ? ` x${r.qty}` : ""}
        </span>
      ))}
      {raisedPo.map((n) => (
        <span
          key={`raised-${n}`}
          style={mutedChip}
          title={`Raised PO ${n} — this order's lines were converted into this purchase order. Procurement provenance: the goods have not been drawn from stock yet, so it is not (yet) a goods source.`}
        >
          {n}
        </span>
      ))}
      {anyAdj && <StockAdjChipMobile />}
      {incoming && (
        <span
          className="money"
          style={{ ...floatingChip, fontSize: 10.5 }}
          title="Incoming — live MRP coverage for the un-arrived remainder, recomputed on every view; it moves as demand moves."
        >
          {incoming.po}
          {incoming.eta ? ` · ETA ${incoming.eta}` : ""}
        </span>
      )}
    </div>
  );
}

export function CommittedBatchRowMobile({ poNo }: { poNo?: string | null }) {
  if (!poNo) return null;
  return (
    <div style={rowStyle}>
      <span style={eyebrowStyle}>Committed PO</span>
      <span
        style={solidChip}
        title={`Committed batch — this line committed to incoming purchase order ${poNo} when the Delivery Order was created (hard from DO). The commitment is stored on the line; a PO cancelled or raised later cannot move it.`}
      >
        {poNo}
      </span>
    </div>
  );
}

const substitutedChip: CSSProperties = {
  fontSize: 10, fontWeight: 700, color: "var(--badge-substituted-fg, #8a5a00)",
  background: "var(--badge-substituted-bg, #fff4d6)", border: "1px solid var(--badge-substituted-line, #f0d79a)", borderRadius: 5, padding: "1px 6px",
};
export function SubstitutedRowMobile({ on }: { on?: boolean }) {
  if (!on) return null;
  return (
    <div style={rowStyle}>
      <span
        style={substitutedChip}
        title="Substituted at dispatch — AutoCount delivered an item code this delivery's sales order does not carry. The code and description are copied from AutoCount verbatim. The line is deliberately not linked to a sales-order line, so the order's outstanding quantity is unchanged until someone decides which ordered item this replaces."
      >
        Substituted at dispatch — not on the SO
      </span>
    </div>
  );
}

export function DeliveredRowMobile({ dos }: { dos: Array<{ doNo: string; qty: number }> }) {
  if (dos.length === 0) return null;
  return (
    <div style={rowStyle}>
      <span style={eyebrowStyle}>Delivered</span>
      {dos.map((d) => (
        <span key={d.doNo} style={solidChip} title="A Delivery Order that shipped this line's goods">
          {d.doNo}
          {(dos.length > 1 || d.qty > 1) ? ` x${d.qty}` : ""}
        </span>
      ))}
    </div>
  );
}

export function StockTagMobile() {
  return (
    <span
      style={{ ...mutedChip, border: "1px dashed #d9ded4", textTransform: "uppercase", letterSpacing: ".4px", fontSize: 10 }}
      title="Stock replenishment — no open Sales Order demand is assigned to this line. MRP will float-assign it automatically when matching demand appears."
    >
      STOCK
    </span>
  );
}

export function PairedSoRowsMobile({
  assigned,
  delivered,
  sourceLinked,
  provenance,
}: {
  assigned: Array<{ soDocNo: string; deliveryDate?: string | null; locked?: boolean; source?: string }>;
  delivered: Array<{ doNo: string; qty: number; soDocNo?: string | null }>;
  sourceLinked?: boolean;
  provenance?: Array<{ soDocNo: string; deliveryDate?: string | null }>;
  }) {
  const rows: Array<{ soDocNo: string; deliveryDate: string | null; floating: boolean; chip: CSSProperties; title: string; dos: Array<{ doNo: string; qty: number }> }> = [];
  for (const a of assigned) {
    const floating = a.locked === false || a.source === "mrp";
    const anchored = !floating && a.source === "delivered";
    rows.push({
      soDocNo: a.soDocNo,
      deliveryDate: a.deliveryDate ?? null,
      floating,
      chip: floating ? floatingChip : anchored ? solidChip : mutedChip,
      title: floating
        ? "Floating — live MRP allocation, recomputed on every view. It moves as demand moves and can disappear."
        : anchored
          ? "Delivered — this line's goods shipped against this Sales Order (anchored history)"
          : sourceLinked === false
            ? "This Sales Order is an MRP allocation — no stored link on the purchase order line"
            : `Bought for ${a.soDocNo} — procurement provenance, not the live assignment.`,
      dos: [],
    });
  }
  for (const d of delivered) {
    const hit = rows.find((r) => r.soDocNo === (d.soDocNo ?? ""));
    if (hit) hit.dos.push({ doNo: d.doNo, qty: d.qty });
    else {
      let orphan = rows.find((r) => r.soDocNo === (d.soDocNo || "—") && r.title.startsWith("This Delivery"));
      if (!orphan) {
        orphan = {
          soDocNo: d.soDocNo || "—", deliveryDate: null, floating: false, chip: solidChip,
          title: "This Delivery Order's Sales Order is not among this line's assignments — shown so the shipment stays visible.",
          dos: [],
        };
        rows.push(orphan);
      }
      orphan.dos.push({ doNo: d.doNo, qty: d.qty });
    }
  }
  const shownSos = new Set(rows.map((r) => r.soDocNo));
  const provExtra = (provenance ?? []).filter((p) => p.soDocNo && !shownSos.has(p.soDocNo));
  if (rows.length === 0 && provExtra.length === 0) {
    return (
      <div style={rowStyle}>
        <span style={eyebrowStyle}>Assigned SO</span>
        <StockTagMobile />
      </div>
    );
  }
  return (
    <div style={{ flexBasis: "100%", display: "flex", flexDirection: "column", gap: 4, marginTop: 4 }}>
      {rows.map((r) => {
        const shipped = r.dos.length > 0;
        return (
          <div key={r.soDocNo} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <span title={r.title} style={r.chip}>
              {r.soDocNo}{r.floating ? " ~" : ""}
            </span>
            <span className="money" style={{ fontSize: 10.5, color: "#9aa093", fontWeight: 600 }}>
              {r.deliveryDate ? formatDate(r.deliveryDate) : "—"}
            </span>
            {r.dos.map((d) => (
              <span key={d.doNo} style={solidChip} title="The Delivery Order that shipped this line's goods for this Sales Order">
                {d.doNo}
                {(r.dos.length > 1 || d.qty > 1) ? ` x${d.qty}` : ""}
              </span>
            ))}
            <span
              style={{
                fontSize: 9, fontWeight: 800, letterSpacing: ".4px", padding: "2px 8px", borderRadius: 20,
                color: shipped ? "var(--badge-stock-ready-fg, #16695f)" : "var(--badge-stock-neutral-fg, #5c6357)",
                background: shipped ? "var(--badge-stock-ready-bg, #e1efed)" : "var(--badge-stock-neutral-bg, #f4f6f3)",
              }}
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
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          {provExtra.map((p) => (
            <span key={`prov-${p.soDocNo}`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span
                style={mutedChip}
                title={`Bought for ${p.soDocNo} — procurement provenance, not the live assignment.`}
              >
                {p.soDocNo}
              </span>
              <span className="money" style={{ fontSize: 10.5, color: "#9aa093", fontWeight: 600 }}>
                {p.deliveryDate ? formatDate(p.deliveryDate) : "—"}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
