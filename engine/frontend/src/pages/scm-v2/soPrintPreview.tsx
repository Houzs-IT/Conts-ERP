import { useMemo, useState, type ReactElement } from "react";
import { PrintPreviewModal, type PrintPreviewRow } from "../../components/scm-v2/PrintPreviewModal";
import { useSoInfoLists, useSoRooms } from "../projects/renovation/customerPropertyApi";
import { projectDatesText } from "../projects/renovation/customerPropertyModel";
import { categoryRooms, newPageRooms } from "../../vendor/scm/lib/so-print-rooms";
import type { SoPrintRooms } from "../../vendor/scm/lib/so-print-rooms";
import { useContract } from "../../lib/renovation/api";
import { useMfgProducts } from "../../vendor/scm/lib/mfg-products-queries";
import { ALL_SO_PDF_COLUMNS, type SoPdfColumns } from "../../vendor/scm/lib/sales-order-pdf";
import { useRenovationCatalog } from "../../vendor/scm/lib/renovation-catalog-queries";
import { SoLinesViewToggle, type SoLinesView } from "./renovationSoAreaLines";

type LineLike = { id: string; item_code: string; description?: string | null };

export function useSoPrintLayout(docNo: string | null | undefined, items: readonly LineLike[], isCategoryShown = false) {
  const renoMode = useSoInfoLists().data?.ready === true;
  const renoRooms = useSoRooms(docNo ?? undefined, renoMode).data ?? null;
  const [printLayout, setPrintLayout] = useState<SoLinesView>("area");
  const [columns, setColumns] = useState<SoPdfColumns>(ALL_SO_PDF_COLUMNS);
  const [pricedLineIds, setPricedLineIds] = useState<string[]>([]);
  const printRooms: SoPrintRooms | undefined = renoMode && renoRooms && renoRooms.roomSections.length > 0
    ? { order: renoRooms.roomSections, byItem: renoRooms.itemRooms } : undefined;
  const areaBreaks = newPageRooms(useContract(printRooms && docNo ? docNo : undefined).data?.sections ?? []);
  const renoDates = renoMode && renoRooms ? projectDatesText(renoRooms.project, "so") : null;
  const pdfText = (t: string) => t.replace(/—/g, "-");
  const printProjectDates = renoDates ? { start: pdfText(renoDates.start), end: pdfText(renoDates.end) } : undefined;
  const catalogQ = useMfgProducts({ enabled: !!printRooms && (isCategoryShown || printLayout === "category") });
  const catalogNames = useRenovationCatalog();
  const categoryView = useMemo(() => {
    if (!printRooms || !catalogQ.data) return undefined;
    const products = new Map(catalogQ.data.map((p) => [p.code, { group: p.category_group || p.category, sub: p.sub_category }]));
    return categoryRooms(items as never, (code) => products.get(code), { groups: catalogNames.groups, subs: catalogNames.all });
  }, [printRooms, catalogQ.data, items, catalogNames.groups, catalogNames.all]);
  const byCategoryOrArea = printLayout === "item" ? undefined : printLayout === "category" ? categoryView ?? printRooms : printRooms;
  const pdfRooms = byCategoryOrArea && byCategoryOrArea === printRooms && areaBreaks.length > 0 ? { ...byCategoryOrArea, breakBefore: areaBreaks } : byCategoryOrArea;
  return {
    renoMode, renoRooms, renoDates, printRooms, categoryView, printLayout, setPrintLayout, columns, setColumns,
    pricedLineIds, setPricedLineIds, lines: items,
    pdfOpts: { rooms: pdfRooms, projectDates: printProjectDates, columns, pricedLineIds },
  };
}

const COLUMN_CHOICES: ReadonlyArray<{ key: keyof SoPdfColumns; label: string }> = [
  { key: "qty", label: "Qty" },
  { key: "unit", label: "Unit" },
  { key: "price", label: "Price" },
  { key: "discount", label: "Discount" },
  { key: "amount", label: "Amount" },
  { key: "subtotal", label: "Subtotal" },
  { key: "original", label: "Original total" },
];

type PrintLayoutChoices = Pick<
  ReturnType<typeof useSoPrintLayout>,
  "printRooms" | "printLayout" | "setPrintLayout" | "columns" | "setColumns" | "pricedLineIds" | "setPricedLineIds" | "lines"
>;

function PrintLayoutOptions({ layout }: { layout: PrintLayoutChoices }): ReactElement {
  const optionRow = "flex flex-wrap items-center justify-between gap-x-3 gap-y-2";
  return (
    <div className="space-y-3">
      {layout.printRooms && (
        <div className={optionRow}>
          <span className="text-[12px] font-semibold text-ink-secondary">PDF layout</span>
          <SoLinesViewToggle view={layout.printLayout} onChange={layout.setPrintLayout} />
        </div>
      )}
      <div className={optionRow}>
        <span className="text-[12px] font-semibold text-ink-secondary">Columns</span>
        <span role="group" aria-label="Columns" className="flex flex-wrap gap-x-4 gap-y-1">
          {COLUMN_CHOICES.map(({ key, label }) => (
            <label key={key} className="flex min-h-7 items-center gap-1.5 text-[12.5px] text-ink [@media(pointer:coarse)]:min-h-11">
              <input
                type="checkbox"
                checked={layout.columns[key]}
                onChange={(e) => layout.setColumns({ ...layout.columns, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </span>
      </div>
      {!layout.columns.price && layout.lines.length > 0 && (
        <div className={optionRow}>
          <span className="text-[12px] font-semibold text-ink-secondary">Price on</span>
          <span role="group" aria-label="Price on" className="flex flex-wrap gap-x-4 gap-y-1">
            {layout.lines.map((line) => (
              <label key={line.id} className="flex min-h-7 items-center gap-1.5 text-[12.5px] text-ink [@media(pointer:coarse)]:min-h-11">
                <input
                  type="checkbox"
                  checked={layout.pricedLineIds.includes(line.id)}
                  onChange={(e) => layout.setPricedLineIds(e.target.checked
                    ? [...layout.pricedLineIds, line.id]
                    : layout.pricedLineIds.filter((id) => id !== line.id))}
                />
                {line.description || line.item_code}
              </label>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

export function useLineCategory(enabled: boolean): (l: { itemCode?: string | null }) => string | null {
  const catalogQ = useMfgProducts({ enabled });
  const names = useRenovationCatalog();
  return useMemo(() => {
    const products = new Map((catalogQ.data ?? []).map((p) => [p.code, { group: p.category_group || p.category, sub: p.sub_category }]));
    return (l) => {
      if (!l.itemCode) return null;
      return categoryRooms([{ id: "x", item_code: l.itemCode }], (code) => products.get(code), { groups: names.groups, subs: names.all }).byItem.x ?? null;
    };
  }, [catalogQ.data, names.groups, names.all]);
}

export function SoPrintPreview({ open, onClose, docNo, companyName, rows, layout, onViewPdf, onPrint, onDownload, docTitle = "Sales Order" }: {
  docTitle?: string;
  open: boolean;
  companyName?: string;
  onClose: () => void;
  docNo: string;
  rows: PrintPreviewRow[];
  layout: PrintLayoutChoices;
  onViewPdf: () => void | Promise<void>;
  onPrint: () => void | Promise<void>;
  onDownload: () => void | Promise<void>;
}) {
  return (
    <PrintPreviewModal
      open={open}
      onClose={onClose}
      docTitle={docTitle}
      docNo={docNo}
      companyName={companyName}
      rows={rows}
      options={<PrintLayoutOptions layout={layout} />}
      onViewPdf={onViewPdf}
      onPrint={onPrint}
      onDownload={onDownload}
    />
  );
}
