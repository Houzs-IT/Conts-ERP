import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateMobileLists } from "./sharedInvalidate";
import { lineIdentity } from "@2990s/shared";
import { todayMyt } from "../vendor/scm/lib/dates";
import { useWarehouses } from "../vendor/scm/lib/inventory-queries";
import { useSuppliers, useCreatePurchaseOrder } from "../vendor/scm/lib/suppliers-queries";
import { useCreateGrn, usePostGrn } from "../vendor/scm/lib/grn-queries";
import { useCreatePurchaseInvoice, usePostPurchaseInvoice } from "../vendor/scm/lib/purchase-invoice-queries";
import { zeroCostRefusalFrom, zeroCostRefusalText } from "../vendor/scm/lib/zero-cost-refusal";
import { reportInBandFailure } from "../vendor/scm/lib/mutation-error";
import { notifyAcNotSent } from "../vendor/scm/lib/ac-not-sent";
import { useNotify } from "../vendor/scm/components/NotifyDialog";
import { MoneyInput } from "../vendor/scm/components/MoneyInput";
import { DateField } from "../vendor/scm/components/DateField";
import { useIdempotencyKey } from "../lib/idempotency";
import { ProjectPicker } from "../conts/Pickers";
import { MobileSkuPicker, type PickedSku } from "./MobileSkuPicker";
import {
  PURCHASE_DOC_CONFIG,
  buildGrnPayload,
  buildPiPayload,
  buildPoPayload,
  createBlockers,
  poConfirmVariantGaps,
  variantGapMessage,
  type PurchaseDocKind,
  type PurchaseHeaderDraft,
  type PurchaseLineDraft,
} from "./mobile-purchase-doc";

let seq = 0;
const newKey = () => `pl${seq++}`;

type Created = { id: string; number: string };

function errorText(err: unknown): string {
  const zc = zeroCostRefusalFrom(err);
  if (zc) return zeroCostRefusalText(zc);
  return err instanceof Error && err.message ? err.message : "Something went wrong.";
}

function PurchaseLine({
  line, onQty, onPrice, onRemark, onProject, onRemove,
}: {
  line: PurchaseLineDraft;
  onQty: (qty: number) => void;
  onPrice: (sen: number | null) => void;
  onRemark: (remark: string) => void;
  onProject: ((projectId: number | null) => void) | null;
  onRemove: () => void;
}) {
  const id = lineIdentity({ code: line.itemCode, description: line.name });
  return (
    <div className="st-line">
      <div className="lh">
        <div style={{ minWidth: 0 }}>
          <div className="sku">{id.primary}</div>
          {line.name && line.name !== id.primary && <div className="code">{line.name}</div>}
        </div>
        <button className="x" onClick={onRemove} aria-label={`Remove ${line.itemCode}`}>×</button>
      </div>
      <div className="qtyrow" style={{ justifyContent: "space-between" }}>
        <div className="stepper">
          <button onClick={() => onQty(line.qty - 1)} aria-label={`Decrease ${line.itemCode}`}>−</button>
          <span className="q tnum" aria-label={`Quantity ${line.itemCode}`}>{line.qty}</span>
          <button onClick={() => onQty(line.qty + 1)} aria-label={`Increase ${line.itemCode}`}>+</button>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, color: "var(--mut)" }}>
          RM
          <MoneyInput
            bare
            inputClassName="cal-sel"
            style={{ width: 110, textAlign: "right" }}
            valueSen={line.unitPriceSen}
            onCommit={(sen) => onPrice(sen)}
            allowBlank
            placeholder="0.00"
            selectOnFocus
            aria-label={`Unit price ${line.itemCode}`}
          />
        </label>
      </div>
      <input
        className="cal-sel"
        value={line.remark}
        onChange={(e) => onRemark(e.target.value)}
        placeholder="Line remark (optional)"
        aria-label={`Remark ${line.itemCode}`}
      />
      {onProject && (
        <ProjectPicker list="purchaseOrders" ariaLabel={`Project ${line.itemCode}`} value={line.projectId} onChange={onProject} inputClass="cal-sel" placeholder="Project: same as the PO" />
      )}
    </div>
  );
}

export function MobilePurchaseDocNew({
  kind,
  onBack,
  onCreated,
  onConvertInstead,
}: {
  kind: PurchaseDocKind;
  onBack: () => void;
  onCreated: () => void;
  onConvertInstead: { label: string; open: () => void } | null;
}) {
  const cfg = PURCHASE_DOC_CONFIG[kind];
  const notify = useNotify();
  const qc = useQueryClient();
  /* One key per mount = one document. MobileApp leaves this screen on success
     (onCreated), so a second document always gets a fresh mount and a fresh key,
     while a re-press after a stalled or half-failed submit REPLAYS the first
     document instead of creating a second one (lib/idempotency.ts). */
  const idemKey = useIdempotencyKey();

  const suppliersQ = useSuppliers({ status: "ACTIVE" });
  const warehousesQ = useWarehouses();
  const createPo = useCreatePurchaseOrder();
  const createGrn = useCreateGrn();
  const postGrn = usePostGrn();
  const createPi = useCreatePurchaseInvoice();
  const postPi = usePostPurchaseInvoice();

  const [header, setHeader] = useState<PurchaseHeaderDraft>(() => ({
    supplierId: "",
    docDate: todayMyt(),
    secondDate: "",
    warehouseId: "",
    reference: "",
    projectId: null,
    notes: "",
  }));
  const [lines, setLines] = useState<PurchaseLineDraft[]>([]);
  const [supplierFilter, setSupplierFilter] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<PurchaseHeaderDraft>) => setHeader((h) => ({ ...h, ...patch }));
  const setLine = (key: string, patch: Partial<PurchaseLineDraft>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const suppliers = useMemo(() => {
    const q = supplierFilter.trim().toLowerCase();
    const all = suppliersQ.data ?? [];
    const hit = q ? all.filter((s) => `${s.code} ${s.name}`.toLowerCase().includes(q)) : all;
    const chosen = all.find((s) => s.id === header.supplierId);
    return chosen && !hit.includes(chosen) ? [chosen, ...hit] : hit;
  }, [suppliersQ.data, supplierFilter, header.supplierId]);

  const blockers = createBlockers(kind, header, lines);
  const canSubmit = blockers.length === 0 && !busy;

  const addSku = (sku: PickedSku) => {
    setPickerOpen(false);
    setLines((prev) => [
      ...prev,
      { key: newKey(), itemCode: sku.itemCode, name: sku.name, itemGroup: sku.itemGroup, qty: 1, unitPriceSen: null, remark: "", projectId: null },
    ]);
  };

  const finish = async (created: Created, asDraft: boolean) => {
    invalidateMobileLists(qc);
    await notify({
      title: `${cfg.label} ${created.number} ${asDraft ? "saved as draft" : "created"}`,
    });
    onCreated();
  };

  const submit = async (asDraft: boolean) => {
    if (!canSubmit) return;
    if (kind === "po" && !asDraft) {
      const gaps = poConfirmVariantGaps(lines);
      if (gaps.length > 0) {
        const msg = variantGapMessage(gaps);
        await notify({ title: msg.title, body: msg.body, tone: "error" });
        return;
      }
    }
    setBusy(true);
    try {
      if (kind === "po") {
        const res = await createPo.mutateAsync({ idempotencyKey: idemKey, ...buildPoPayload(header, lines, asDraft) });
        await notifyAcNotSent(notify, res, "Purchase order");
        await finish({ id: res.id, number: res.poNumber }, asDraft);
      } else if (kind === "grn") {
        const res = await createGrn.mutateAsync({ idempotencyKey: idemKey, ...buildGrnPayload(header, lines, asDraft) });
        reportInBandFailure("Goods receipt saved, but the stock was not received", res as { movementErrors?: string[] });
        if (!asDraft) await postGrn.mutateAsync(res.id);
        await notifyAcNotSent(notify, res, "Goods receipt");
        await finish({ id: res.id, number: res.grnNumber }, asDraft);
      } else {
        const res = await createPi.mutateAsync({ idempotencyKey: idemKey, ...buildPiPayload(header, lines, asDraft) });
        /* PurchaseInvoiceNew: "Auto-post (Confirm) so PI lands in POSTED state".
           Without it the AP liability is never recorded. */
        if (!asDraft) await postPi.mutateAsync(res.id);
        await notifyAcNotSent(notify, res, "Purchase invoice");
        await finish({ id: res.id, number: res.invoiceNumber }, asDraft);
      }
    } catch (err) {
      await notify({ title: `${cfg.label} not saved`, body: errorText(err), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const field = (placement: "row" | "column", label: string, control: React.ReactNode) => (
    <div className="st-fld" style={placement === "column" ? { flex: "none" } : undefined}>
      <span className="st-fl">{label}</span>
      {control}
    </div>
  );

  return (
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <button className="back" onClick={onBack}><span className="chev">‹</span> Back</button>
          <span className="eyebrow">Purchasing · New</span>
        </div>
        <div className="hdr-row" style={{ marginTop: 2 }}>
          <div className="scr-title">{cfg.title}</div>
        </div>
      </header>

      <div
        className="hz-scroll"
        style={{ flex: 1, overflowY: "auto", padding: 14, paddingBottom: 40, display: "flex", flexDirection: "column", gap: 12 }}
      >
        {onConvertInstead && (
          <button className="chip" style={{ alignSelf: "flex-start" }} onClick={onConvertInstead.open}>
            {onConvertInstead.label}
          </button>
        )}

        {field("column", "Supplier", (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <input
              className="cal-sel"
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              placeholder="Search supplier code or name"
              aria-label="Search supplier"
            />
            <select
              className="cal-sel"
              aria-label="Supplier"
              value={header.supplierId}
              onChange={(e) => set({ supplierId: e.target.value })}
            >
              <option value="">
                {suppliersQ.isLoading ? "Loading suppliers…" : suppliersQ.isError ? "Could not load suppliers" : "Select supplier…"}
              </option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
              ))}
            </select>
          </div>
        ))}

        <div className="st-whrow" style={{ flex: "none" }}>
          {field("row", cfg.docDateLabel, (
            <DateField fullWidth className="cal-sel" value={header.docDate} onChange={(iso) => set({ docDate: iso })} aria-label={cfg.docDateLabel} />
          ))}
          {cfg.secondDateLabel && field("row", cfg.secondDateLabel, (
            <DateField fullWidth className="cal-sel" value={header.secondDate} onChange={(iso) => set({ secondDate: iso })} aria-label={cfg.secondDateLabel} />
          ))}
        </div>

        {cfg.warehouseLabel && field("column", cfg.warehouseLabel, (
          <select
            className="cal-sel"
            aria-label={cfg.warehouseLabel}
            value={header.warehouseId}
            onChange={(e) => set({ warehouseId: e.target.value })}
          >
            <option value="">{warehousesQ.isError ? "Could not load warehouses" : "Select warehouse…"}</option>
            {(warehousesQ.data ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.code}</option>
            ))}
          </select>
        ))}

        {cfg.referenceLabel && field("column", cfg.referenceLabel, (
          <input className="cal-sel" value={header.reference} onChange={(e) => set({ reference: e.target.value })} aria-label={cfg.referenceLabel} placeholder="Optional" />
        ))}

        {kind === "po" && field("column", "Project", (
          <ProjectPicker list="purchaseOrders" value={header.projectId} onChange={(projectId) => set({ projectId })} inputClass="cal-sel" placeholder="For every line, unless it names its own" />
        ))}

        {field("column", "Remarks", (
          <input className="cal-sel" value={header.notes} onChange={(e) => set({ notes: e.target.value })} aria-label="Remarks" placeholder="Optional" />
        ))}

        <div className="sc-sl"><span className="t">Items</span><span className="ln" /></div>
        {lines.map((l) => (
          <PurchaseLine
            key={l.key}
            line={l}
            onQty={(qty) => setLine(l.key, { qty: Math.max(1, qty) })}
            onPrice={(sen) => setLine(l.key, { unitPriceSen: sen })}
            onRemark={(remark) => setLine(l.key, { remark })}
            onProject={kind === "po" ? (projectId) => setLine(l.key, { projectId }) : null}
            onRemove={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
          />
        ))}
        <button className="st-addln" style={{ flex: "none" }} onClick={() => setPickerOpen(true)}>+ Add item</button>

        {blockers.length > 0 && (
          <div className="st-warn" role="status" style={{ flex: "none" }}>
            {blockers.join(" ")}
          </div>
        )}
      </div>

      <div className="actbar" style={{ display: "flex", gap: 10 }}>
        <button
          className="btn-ghost"
          disabled={!canSubmit}
          style={{ opacity: canSubmit ? 1 : 0.5 }}
          onClick={() => void submit(true)}
        >
          Save draft
        </button>
        <button
          className="btn"
          disabled={!canSubmit}
          style={{ opacity: canSubmit ? 1 : 0.5 }}
          onClick={() => void submit(false)}
        >
          {busy ? "Saving…" : cfg.confirmLabel}
        </button>
      </div>

      {pickerOpen && <MobileSkuPicker onPick={addSku} onClose={() => setPickerOpen(false)} />}
    </div>
  );
}

export default MobilePurchaseDocNew;
