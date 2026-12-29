/* The one way to add raw materials (owner, 5 Nov 2026), on SKU Composition and on a production order: search, tick as
   many as needed, set each quantity, add them together. A material missing from the list can be created here. */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "../../components/Button";
import { useNotify } from "../../vendor/scm/components/NotifyDialog";
import { useToast } from "../../hooks/useToast";
import { useDebouncedSearchTerm } from "../../hooks/useServerSearch";
import { useCreateMfgProduct, type NewMfgProductInput } from "../../vendor/scm/lib/mfg-products-queries";
import { useRawSkus, useRawSkusByCode, type RawSkuSupplier } from "../../vendor/scm/lib/production-order-queries";
import { userErrorText } from "../../lib/error-sentences";
import { TIN_SIZE_HINT, catalogItemReader, groupSkusByItem, isSoldByLitreContainer, tinSizeLabelOf } from "../../vendor/scm/lib/sku-items";
import { TinSizeInput } from "../../vendor/scm/components/TinSizeInput";

export interface RawSku {
  code: string; name: string | null; uom?: string | null; suppliers?: readonly RawSkuSupplier[];
  size_label?: string | null; itemKey?: string; parentCode?: string | null; parentName?: string | null;
}
export interface RawPick { code: string; qty: number }

const LABEL = "font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted";
const INPUT = "h-8 w-full rounded-md border border-border bg-surface px-2 text-[13px]";
const ROW = "grid grid-cols-[24px_minmax(0,1fr)_44px_84px] items-center gap-2 px-2 sm:grid-cols-[24px_minmax(0,1.4fr)_minmax(0,1fr)_44px_84px]";

const supplierLabel = (supplier: RawSkuSupplier): string => supplier.name || supplier.code;
function describeSuppliers(suppliers: readonly RawSkuSupplier[] | undefined): string {
  const mainSupplier = suppliers?.at(0);
  if (!mainSupplier) return "No supplier";
  const otherCount = (suppliers?.length ?? 0) - 1;
  return otherCount > 0 ? `${supplierLabel(mainSupplier)} +${otherCount} more` : supplierLabel(mainSupplier);
}

export function RawMaterialAddPanel({ taken, qtyLabel = "Qty", seed, extra, footnote, onAdd, onCancel }: {
  /** Already on this document: not offered again. */
  taken?: ReadonlySet<string>;
  qtyLabel?: string;
  /** Ticks these with these quantities (copy from another SKU); a new object applies again. */
  seed?: Record<string, string>;
  /** Fields that apply to everything ticked (dates, a remark). */
  extra?: ReactNode;
  footnote?: ReactNode;
  onAdd: (picks: RawPick[]) => Promise<void>;
  onCancel?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [pickedRows, setPickedRows] = useState<Record<string, RawSku>>({});
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ code: string; name: string; size: string; uom: string } | null>(null);
  const { requestTerm, isDebouncing } = useDebouncedSearchTerm(search);
  const results = useRawSkus(true, requestTerm);
  const seedCodes = useMemo(() => Object.keys(seed ?? {}), [seed]);
  const seededRows = useRawSkusByCode(seedCodes);
  const createSku = useCreateMfgProduct();
  const qc = useQueryClient();
  const notify = useNotify();
  const toast = useToast();

  useEffect(() => { if (seed) setPicked((p) => ({ ...p, ...seed })); }, [seed]);

  const resultRows = useMemo(() => results.data?.skus ?? [], [results.data]);
  const codes = Object.keys(picked);
  const offered = useMemo(() => {
    const knownRows = new Map<string, RawSku>([...(seededRows.data ?? []), ...Object.values(pickedRows), ...resultRows].map((row) => [row.code, row]));
    const tickedRows = codes.filter((code) => !taken?.has(code)).map((code) => knownRows.get(code) ?? { code, name: null });
    return [...tickedRows, ...resultRows.filter((row) => !(row.code in picked) && !taken?.has(row.code))];
  }, [resultRows, seededRows.data, pickedRows, picked, codes, taken]);
  const offeredItems = useMemo(() => groupSkusByItem(offered, catalogItemReader), [offered]);
  const shownItemCount = useMemo(() => groupSkusByItem(resultRows, catalogItemReader).length, [resultRows]);
  const canDraftHaveSize = isSoldByLitreContainer(draft?.uom ?? "");
  const draftSize = canDraftHaveSize ? tinSizeLabelOf(draft?.size ?? "") : null;
  const isDraftSizeValid = !canDraftHaveSize || !draft?.size || draftSize !== null;
  const isSearching = isDebouncing || results.isFetching;
  const valid = codes.length > 0 && codes.every((c) => Number(picked[c]) > 0);

  const toggle = (sku: RawSku) => {
    setPickedRows((rows) => ({ ...rows, [sku.code]: sku }));
    setPicked((p) => {
      if (sku.code in p) { const { [sku.code]: _gone, ...rest } = p; return rest; }
      return { ...p, [sku.code]: "1" };
    });
  };
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await onAdd(codes.map((code) => ({ code, qty: Number(picked[code]) })));
      setPicked({});
      setPickedRows({});
      setSearch("");
    } catch (e) {
      notify({ title: "Raw material not added", body: userErrorText(e, "Refresh to check, then try again."), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const create = () => {
    if (!draft || !isDraftSizeValid) return;
    const baseCode = draft.code.trim().toUpperCase();
    const baseName = draft.name.trim();
    const sizeFields = draftSize ? { baseModel: baseCode, sizeLabel: draftSize, sizeCode: draftSize } : {};
    const body = {
      code: draftSize ? `${baseCode}-${draftSize}` : baseCode, name: draftSize ? `${baseName} ${draftSize}` : baseName,
      category: "RAW", subCategory: "OTHER_RAW", uom: draft.uom.trim() || "PCS", ...sizeFields,
    } as NewMfgProductInput;
    createSku.mutate(body, {
      onSuccess: (r) => {
        void qc.invalidateQueries({ queryKey: ["production-raw-skus"] });
        const paintFields = draftSize ? { size_label: draftSize, itemKey: baseCode, parentCode: baseCode, parentName: baseName } : {};
        setPickedRows((rows) => ({ ...rows, [r.code]: { code: r.code, name: body.name, uom: body.uom, ...paintFields } }));
        setPicked((p) => ({ ...p, [r.code]: "1" }));
        setDraft(null);
        toast.success(`${r.code} created`);
      },
      onError: (error) => { notify({ title: "Raw material not created", body: userErrorText(error, "Refresh to check, then try again."), tone: "error" }); },
    });
  };

  const renderSku = (sku: RawSku, sizeLabel: string | null) => {
    const isTicked = sku.code in picked;
    return (
      <label key={sku.code} className={`${ROW} cursor-pointer border-b border-border-subtle py-1 last:border-b-0 ${sizeLabel ? "min-h-11" : ""} ${isTicked ? "bg-accent/10" : "hover:bg-surface-2"}`}>
        <input type="checkbox" aria-label={sku.name ? `${sku.code} · ${sku.name}` : sku.code} checked={isTicked} onChange={() => toggle(sku)} />
        <span className={`min-w-0 ${sizeLabel ? "pl-3" : ""}`}>
          <span className="block break-words text-[12.5px] font-semibold text-ink">{sizeLabel ?? (sku.name || sku.code)}</span>
          <span className="block break-words font-mono text-[11px] text-ink-muted">{sku.code}</span>
          <span className="block break-words text-[11px] text-ink-secondary sm:hidden">{describeSuppliers(sku.suppliers)}</span>
        </span>
        <span title={sku.suppliers?.map(supplierLabel).join(", ")} className="hidden min-w-0 break-words text-[12px] text-ink-secondary sm:block">{describeSuppliers(sku.suppliers)}</span>
        <span className="text-[12px] text-ink-muted">{sku.uom ?? ""}</span>
        {isTicked ? (
          <input
            type="number" min="0" step="any" aria-label={`New quantity of ${sku.code}`} value={picked[sku.code]}
            onFocus={(event) => event.currentTarget.select()} onChange={(event) => setPicked((current) => ({ ...current, [sku.code]: event.target.value }))}
            className="h-7 w-full rounded-md border border-border bg-surface px-2 text-right text-[13px]"
          />
        ) : <span />}
      </label>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <input aria-label="Search raw materials" className={INPUT} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by code, name, supplier or supplier SKU" />
      <div className="overflow-hidden rounded-md border border-border">
        <div className={`${ROW} border-b border-border bg-surface-2 py-1.5`}>
          <span /><span className={LABEL}>Raw material</span><span className={`${LABEL} hidden sm:block`}>Supplier</span><span className={LABEL}>Unit</span><span className={`${LABEL} text-right`}>{qtyLabel}</span>
        </div>
        <div role="group" aria-label="Raw materials" className="max-h-[260px] overflow-y-auto">
          {offeredItems.map(({ key, parentCode, parentName, skus }) => parentCode == null ? renderSku(skus[0], null) : (
            <div key={key} role="group" aria-label={parentName ?? parentCode} className="border-b border-border-subtle last:border-b-0">
              <div className="px-2 pb-0.5 pt-1.5">
                <span className="block break-words text-[12.5px] font-semibold text-ink">{parentName ?? parentCode}</span>
                <span className="block break-words font-mono text-[11px] text-ink-muted">{parentCode}</span>
              </div>
              {skus.map((sku) => renderSku(sku, sku.size_label ?? sku.code))}
            </div>
          ))}
          {offered.length === 0 && !isSearching && <p className="px-3 py-3 text-[12.5px] text-ink-muted">No raw material matches.</p>}
        </div>
        {(isSearching || results.data?.more) && (
          <p role="status" className="border-t border-border-subtle px-3 py-1.5 text-[11.5px] text-ink-muted">
            {isSearching ? "Searching…" : `Showing ${shownItemCount.toLocaleString("en-MY")} of ${(results.data?.total ?? 0).toLocaleString("en-MY")}. Type to narrow.`}
          </p>
        )}
      </div>

      {draft ? (
        <div className={`grid grid-cols-1 items-end gap-2 rounded-md border border-border-subtle bg-surface-2 p-2 ${canDraftHaveSize ? "sm:grid-cols-[130px_minmax(0,1fr)_72px_72px_auto_auto]" : "sm:grid-cols-[130px_minmax(0,1fr)_72px_auto_auto]"}`}>
          <label className="block"><span className={LABEL}>New code</span><input aria-label="New raw material code" className={INPUT} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} /></label>
          <label className="block"><span className={LABEL}>Name</span><input aria-label="New raw material name" className={INPUT} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="block"><span className={LABEL}>Unit</span><input aria-label="New raw material unit" className={INPUT} value={draft.uom} onChange={(e) => setDraft({ ...draft, uom: e.target.value })} /></label>
          {canDraftHaveSize && <label className="block"><span className={LABEL}>Size</span><TinSizeInput aria-label="New raw material size in litres" aria-invalid={!isDraftSizeValid} className={INPUT} litres={draft.size} onLitresChange={(size) => setDraft({ ...draft, size })} /></label>}
          <Button onClick={create} disabled={!draft.code.trim() || !draft.name.trim() || !isDraftSizeValid || createSku.isPending}>{createSku.isPending ? "Creating…" : "Create"}</Button>
          <Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button>
          {!isDraftSizeValid && <p role="alert" className="col-span-full text-[11.5px] text-ink-secondary">{TIN_SIZE_HINT}</p>}
        </div>
      ) : (
        <p className="text-[11.5px] text-ink-muted">
          Not on the list?{" "}
          <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setDraft({ code: "", name: "", size: "", uom: "PCS" })}>Create a new raw material</button>
        </p>
      )}

      {extra}
      {footnote && <p className="text-[11.5px] text-ink-muted">{footnote}</p>}

      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-[12px] text-ink-secondary">{codes.length} ticked</span>
        {onCancel && <Button variant="secondary" onClick={onCancel} disabled={busy}>Close</Button>}
        <Button icon={<Plus size={14} />} onClick={() => void submit()} disabled={!valid || busy}>
          {busy ? "Adding…" : codes.length > 1 ? `Add ${codes.length} raw materials` : "Add raw material"}
        </Button>
      </div>
    </div>
  );
}
