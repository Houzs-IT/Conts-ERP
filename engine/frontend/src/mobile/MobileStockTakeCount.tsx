import { useEffect, useState } from "react";
import { userErrorText } from "../lib/error-sentences";
import { useUnsavedWork } from "../lib/unsavedWork";
import { formatDate } from "../lib/utils";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { useNotify } from "../vendor/scm/components/NotifyDialog";
import { useStockTakeDetail, useUpdateStockTakeLines } from "../vendor/scm/lib/stock-queries";
import { statusLabel } from "../vendor/scm/lib/status-pill";
import { warehouseLabel } from "../vendor/scm/lib/warehouse-label";
import {
  changedLineUpdates,
  groupSheet,
  keepUnsavedEntries,
  parseCounted,
  type LineDraft,
  type SheetRow,
  type SizeCell,
} from "../pages/scm/stock-take-grouping";
import { StockTakeSizeCounts } from "../pages/scm/StockTakeSizeCounts";
import { FullPageButton } from "./FullPageButton";

type CountCard = {
  key: string;
  title: string;
  subtitle: string;
  cells: SizeCell[];
};

const toCountCards = (row: SheetRow): CountCard[] => {
  if (row.kind === "paint") {
    return [{ key: row.key, title: row.parentName, subtitle: row.parentCode, cells: row.cells }];
  }
  return row.group.lines.map((draft) => ({
    key: draft.id,
    title: draft.productName ?? draft.itemCode,
    subtitle: draft.variantLabel ? `${draft.itemCode} · ${draft.variantLabel}` : draft.itemCode,
    cells: [{ kind: "line", sizeLabel: null, draft }],
  }));
};

const matchesSearch = (draft: LineDraft, needle: string): boolean =>
  [draft.itemCode, draft.productName, draft.variantLabel, draft.source.parent_code, draft.source.parent_name]
    .some((text) => (text ?? "").toLowerCase().includes(needle));

export function MobileStockTakeCount({ takeId, canCount, onBack }: { takeId: string; canCount: boolean; onBack: () => void }) {
  const detail = useStockTakeDetail(takeId);
  const update = useUpdateStockTakeLines();
  const notify = useNotify();
  const askConfirm = useConfirm();
  const [drafts, setDrafts] = useState<LineDraft[]>([]);
  const [search, setSearch] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const serverLines = detail.data?.lines;
    if (serverLines) setDrafts((previous) => keepUnsavedEntries(previous, serverLines));
  }, [detail.data]);

  const take = detail.data?.take;
  const isEditable = canCount && take?.status === "OPEN";
  const isBlind = detail.data?.viewer?.blindActive ?? false;
  const changed = changedLineUpdates(drafts);
  const hasUnsaved = isEditable && changed.length > 0;
  useUnsavedWork(hasUnsaved);

  const needle = search.trim().toLowerCase();
  const shownDrafts = needle ? drafts.filter((draft) => matchesSearch(draft, needle)) : drafts;
  const cards = groupSheet(shownDrafts, detail.data?.otherSizes ?? []).flatMap(toCountCards);
  const countedTotal = drafts.filter((draft) => parseCounted(draft.countedQtyInput) != null).length;

  const leave = async () => {
    if (hasUnsaved && !(await askConfirm({
      title: "Leave without saving your counts?",
      body: "The counts you typed will be lost.",
      confirmLabel: "Leave",
      cancelLabel: "Keep counting",
      danger: true,
    }))) return;
    onBack();
  };

  const save = () => {
    if (!take) return;
    setIsSaving(true);
    update.mutate(
      { id: take.id, lines: changed },
      {
        onSuccess: () => { void detail.refetch().finally(() => setIsSaving(false)); },
        onError: (error) => { setIsSaving(false); void notify({ title: "Save failed", body: userErrorText(error, "Something went wrong."), tone: "error" }); },
      },
    );
  };

  const setCount = (lineId: string, countedQtyInput: string) =>
    setDrafts((current) => current.map((draft) => (draft.id === lineId ? { ...draft, countedQtyInput } : draft)));

  return (
    <div className="hz-m" style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <button className="back" style={{ minHeight: 44 }} onClick={() => { void leave(); }}>
            <span className="chev">‹</span> Stock Take
          </button>
          <FullPageButton />
        </div>
        {take && (
          <>
            <div className="scr-title">{warehouseLabel(take.warehouse) ?? take.take_no}</div>
            <div className="eyebrow">
              {take.take_no} · {formatDate(take.take_date)} · {statusLabel("stockTake", take.status)}
              {!isEditable && " · Read only"}
            </div>
            <div className="searchbar" style={{ marginTop: 8, minHeight: 44 }}>
              <input type="search" className="count-input" value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Filter by code or name" aria-label="Filter the count sheet" />
            </div>
          </>
        )}
      </header>

      <div className="scroll" data-count-sheet="" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        {detail.isPending && <div className="empty">Loading…</div>}
        {detail.error && <div className="empty" role="alert">{userErrorText(detail.error, "Stock take not found.")}</div>}
        {take && cards.length === 0 && (
          <div className="empty">{drafts.length === 0 ? "No lines on this stock take." : "No lines match the search."}</div>
        )}
        {take && cards.map((card) => (
          <article key={card.key} className="card" style={{ flex: "none", padding: 12, minWidth: 0 }}>
            <div className="card-t" style={{ overflowWrap: "anywhere" }}>{card.title}</div>
            <div className="card-sub" style={{ marginBottom: 8, overflowWrap: "anywhere" }}>{card.subtitle}</div>
            <StockTakeSizeCounts
              takeId={take.id}
              cells={card.cells}
              isBlind={isBlind}
              isEditable={isEditable}
              isStacked
              isSaving={isSaving}
              inputClassName="fld-i count-input"
              onCount={setCount}
              onAdded={() => { void detail.refetch(); }}
            />
          </article>
        ))}
      </div>

      {isEditable && (
        <div className="actbar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span className="tnum" role="status" style={{ fontSize: 13, fontWeight: 700 }}>{countedTotal} of {drafts.length} counted</span>
          <button className="btn" style={{ width: "auto", minWidth: 140, opacity: hasUnsaved ? 1 : 0.5 }} onClick={save} disabled={!hasUnsaved || isSaving}>
            {isSaving ? "Saving…" : "Save counts"}
          </button>
        </div>
      )}
    </div>
  );
}
