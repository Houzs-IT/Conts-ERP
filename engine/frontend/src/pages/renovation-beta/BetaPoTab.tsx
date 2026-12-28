/* Beta workspace > PO (owner, 24 Oct 2026): the project's line manager. Every current line of its sales order(s),
   after VOs, by category: SKU, description, variants, qty, amount, when to order, when to deliver, and whether the goods
   were received (GR) and delivered (DO).

   The tab reads as plain text until Edit is pressed (owner, 24 Oct 2026). In edit mode the pale yellow fields change
   the line, and "Save & post to VO" applies every change to the sales order at once and keeps it as one VO per order
   (no approval: renovationBetaLines.ts postVo). The dates are not VOs and save as they are set: on a line a PO holds
   they change the PO itself; before that they are the plan. A category band sets the date of every line in it through
   the same per-line paths, and the lines show the new date at once (owner, 3 Nov 2026: a band date seemed not to reach
   its lines); a line whose date cannot move from here says why. The lines sit straight under their category: no
   sub-category bands (owner, 3 Nov 2026). The SKU and qty are read-only here, a VO changes them, and the supplier is
   chosen in MRP (owner, 5 Nov 2026). A document's own fields are changed in its editor, not here: the PO number opens the
   PO and the GR and DO links their tabs (owner, 4 Nov 2026). A PO a VO changed is flagged until purchasing confirms the
   PO change. */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { ProductionOrderChips } from "../scm-v2/ProductionOrderChips";
import { AlertTriangle, Camera, ChevronDown, ChevronRight, FileDown, GripVertical, Pencil } from "lucide-react";
import { useAuth } from "../../auth/AuthContext";
import { buildQueryKey, useQuery } from "../../hooks/useQuery";
import { useQueryClient } from "@tanstack/react-query";
import { money } from "../projects/renovation/renovationModel";
import { WS, WsBadge, WsDialog, WsEmpty, WsFilterPill, WsPageHead, TONE_QUIET, TONE_WAIT, btnStyle, inputStyle } from "./BetaWsUi";
import { WsStat, WsStats, metaStyle, thStyle } from "./BetaVoPoUi";
import type { BetaTabProps } from "./betaShared";
import { dayMonth, dayMonthYear } from "./renovationBetaModel";
import { lineDocs, type LineDoc } from "./renovationBetaDocsModel";
import { DocCell, useOpenDoc, type DocTab } from "./BetaLineDocs";
import { betaSiteApi } from "./renovationBetaSiteApi";
import { betaMediaApi } from "./renovationBetaMediaApi";
import { PhotoUploadDialog, type UploadTarget } from "./BetaPhotoUpload";
import { BetaLineMaterials } from "./BetaLineMaterials";
import { LineApprovedDrawings } from "./BetaApprovedDrawings";
import { BANDS, BETA, TONES } from "./renovationBetaTheme";
import { voPoApi } from "./renovationBetaVoPo";
import { LinePhotoThumbs, photoCount, type LinePhotoSet } from "./BetaLinePhotos";
import {
  amountAfter, byAreaBlocks, byCategory, livePo, specLocked, SPEC_LOCKED_NOTE, dateFixedReason, dateSettable, editProblem, editWords, effectiveEdit, groupDate, groupDateTargets, groupRange, lineDates, lineLate,
  linesApi, picksSupplier, postVo, refusalText, supplierOf, withDate,
  contractLineEdits, postContractLines, variantsAfter, voBatches,
  type LineEdit, type LinesAnswer, type VoBatch, type ManagedLine, type PendingPoChange, type PostedVo,
} from "./renovationBetaLines";
import { buildVariantSummary } from "../../vendor/shared/variant-summary";
import { RenovationVariantPicker, hasVariantPickers } from "../../vendor/scm/components/renovationVariantPicker";
import { BetaLoading } from "./BetaLoading";
import { GrowingTextarea } from "../../vendor/scm/components/GrowingTextarea";
import { SoStockPill } from "../../components/SoSourceChips";
import type { SoLineCoverage } from "../../vendor/scm/lib/sales-order-queries";
import { useProjectLineStock } from "./renovationBetaStock";
import { downloadSoPdfs } from "../scm-v2/soPdfDownload";
import type { SoPrintRooms } from "../../vendor/scm/lib/so-print-rooms";
import { applyHandOrder, bandParts, MIN_COLUMN_PCT, moveCategory, moveColumn, sortByDates, useHandOrder, usePoColumns, usePoColumnWidths, type PoColumn } from "./renovationPoColumns";

const EDIT_BG = TONES.amber.soft;
const EDIT_LINE = TONES.amber.line;
const editInput: CSSProperties = { ...inputStyle, minHeight: 30, height: 30, fontSize: 12.5, background: EDIT_BG, borderColor: EDIT_LINE, padding: "0 6px" };
/* Below this width of the tab the table becomes stacked row cards: every column fits from here up (1280-1600px
   screens, 80% zoom included), and nothing is ever hidden or scrolled sideways. */
const TABLE_MIN = 1040;
const ellipsis: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };
const cellStyle: CSSProperties = { padding: "6px 6px", fontSize: 13, borderBottom: `1px solid ${WS.rowLine}`, verticalAlign: "middle", overflow: "hidden" };
const headStyle: CSSProperties = { ...thStyle, padding: "8px 6px", fontSize: 11.5, ...ellipsis };

const COLUMN_HEAD: Record<PoColumn, { label: string; title?: string; right?: boolean }> = {
  sku: { label: "SKU" }, desc: { label: "Description" }, variants: { label: "Variants" }, qty: { label: "Qty", right: true }, amount: { label: "Amount", right: true },
  /* Starting and Ending on the project, not Processing and Delivery (owner, 2 Dec 2026). */
  orderOn: { label: "Starting", title: "Starting date" }, deliverOn: { label: "Ending", title: "Ending date" },
  supplier: { label: "Supplier", title: "Who the line is bought from; MRP and Create PO start from it" }, warehouse: { label: "Receive at", title: "The warehouse the goods are received at; MRP and the PO follow it" },
  stock: { label: "Stock", title: "Same verdict as the sales order page" }, po: { label: "PO" }, gr: { label: "GR" }, do: { label: "DO" },
};

/** The tab's own width, so the layout follows the space it has (inside Property OS it is not the window's). */
function useWidth(): [(el: HTMLDivElement | null) => void, number] {
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    setW(el.clientWidth);
    ro.current = new ResizeObserver((es) => { const e = es[0]; if (e) setW(e.contentRect.width); });
    ro.current.observe(el);
  }, []);
  return [ref, w];
}

type PlanDate = "orderOn" | "deliverOn";

export function BetaPoTab(p: BetaTabProps): ReactElement {
  const q = useQuery(["renovation-beta", "lines", p.projectId], () => linesApi.lines(p.projectId), [p.projectId]);
  const queryClient = useQueryClient();
  /* A saved date or supplier shows on its lines at once, before the reload answers: under load the reload can be slow,
     and the band then looked as if it had not reached its lines. */
  const patchLines = (ids: ReadonlySet<string>, fn: (l: ManagedLine) => ManagedLine): void => {
    queryClient.setQueryData<LinesAnswer>(buildQueryKey(["renovation-beta", "lines", p.projectId], [p.projectId]),
      (old) => (old ? { ...old, lines: old.lines.map((l) => (ids.has(l.id) ? fn(l) : l)) } : old));
  };
  const vo = useQuery(["renovation-beta", "vo", p.projectId], () => voPoApi.vo(p.projectId), [p.projectId]);
  const site = useQuery(["renovation-beta", "site", p.projectId], () => betaSiteApi.site(p.projectId), [p.projectId]);
  const openDoc = useOpenDoc();
  const photos = useQuery(["renovation-beta", "photos", p.projectId], () => betaMediaApi.photos(p.projectId), [p.projectId]);
  const [uploading, setUploading] = useState<UploadTarget | null>(null);
  const { order, moved, setOrder } = usePoColumns();
  const { widths, widthOf, setWidths } = usePoColumnWidths();
  const tableRef = useRef<HTMLTableElement | null>(null);
  /* Dragging a column's right edge sets its width; the next column gives or takes the same amount. */
  const startResize = (ev: ReactPointerEvent, c: PoColumn): void => {
    ev.preventDefault(); ev.stopPropagation();
    const tableW = tableRef.current?.getBoundingClientRect().width ?? 0;
    const i = (columns as readonly PoColumn[]).indexOf(c);
    const next = columns[i + 1];
    if (!tableW || !next) return;
    const start = ev.clientX;
    const a0 = widthOf(c, d.finance), b0 = widthOf(next, d.finance);
    let last: Record<string, number> = widths;
    const move = (e: PointerEvent): void => {
      const dPct = ((e.clientX - start) / tableW) * 100;
      const a = Math.min(a0 + b0 - MIN_COLUMN_PCT, Math.max(MIN_COLUMN_PCT, a0 + dPct));
      last = { ...widths, [c]: Math.round(a * 10) / 10, [next]: Math.round((a0 + b0 - a) * 10) / 10 };
      setLiveWidths(last);
    };
    const up = (): void => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      setLiveWidths(null); setWidths(last);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const [liveWidths, setLiveWidths] = useState<Record<string, number> | null>(null);
  const shownWidth = (c: PoColumn): number => liveWidths?.[c] ?? widthOf(c, d.finance);
  const [dragging, setDragging] = useState<PoColumn | null>(null);
  const [dropOn, setDropOn] = useState<PoColumn | null>(null);
  /* Categories, subcategories and lines sort by date; a dragged one keeps its place (owner, 17 Nov 2026). */
  const hand = useHandOrder(p.projectId);
  const [dragItem, setDragItem] = useState<{ level: "cat" | "sub" | "line"; key: string; parent: string; label: string } | null>(null);
  /* Where the pointer is while dragging: the dragged item's card follows it (owner, 18 Nov 2026). */
  const [ghostAt, setGhostAt] = useState<{ x: number; y: number } | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  useEffect(() => {
    if (!dragItem) return;
    /* Let go anywhere: a row that takes the drop has already handled it. */
    const up = (): void => { window.setTimeout(() => { setDragItem(null); setDropKey(null); setGhostAt(null); }, 0); };
    const move = (e: PointerEvent): void => setGhostAt({ x: e.clientX, y: e.clientY });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointermove", move);
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("pointermove", move); };
  }, [dragItem]);
  const { can } = useAuth();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, LineEdit>>({});
  /* The variants dialog of one line, at the tab's level like the SKU picker: inside the table row a cell clips it. */
  const [varying, setVarying] = useState<ManagedLine | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  const [result, setResult] = useState<PostedVo[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [materialsOf, setMaterialsOf] = useState<ManagedLine | null>(null);
  const [exporting, setExporting] = useState(false);
  const [wrapRef, width] = useWidth();

  const lines = q.data?.lines ?? [];
  const [view, setView] = useState<"category" | "area">("category");
  const baseTree = useMemo(() => (view === "area" ? byAreaBlocks(lines) : byCategory(lines)), [lines, view]);
  /* A category keeps its colour wherever it moves to. */
  const bandOf = useMemo(() => new Map(baseTree.map((c, i) => [c.key, BANDS[i % BANDS.length]])), [baseTree]);
  const tree = useMemo(() => applyHandOrder(sortByDates(baseTree), hand.hand), [baseTree, hand.hand]);
  /* What a draggable band or line needs: siblings move among themselves only. */
  const dragProps = (level: "cat" | "sub" | "line", key: string, parent: string, siblings: readonly string[], label: string): BandDrag | undefined => {
    if (siblings.length < 2) return undefined;
    const mine = !!dragItem && dragItem.level === level && dragItem.parent === parent;
    return {
      dragging: dragItem?.key === key, target: mine && dropKey === key && dragItem.key !== key, active: mine,
      onStart: () => setDragItem({ level, key, parent, label }),
      onEnter: () => { if (mine) setDropKey(key); },
      onDrop: () => {
        if (mine && dragItem.key !== key) {
          const next = moveCategory(siblings, dragItem.key, key);
          if (level === "cat") hand.setCats(next); else if (level === "sub") hand.setSubs(parent, next); else hand.setLines(parent, next);
        }
        setDragItem(null); setDropKey(null);
      },
    };
  };
  const batches = useMemo(() => voBatches(lines, edits), [lines, edits]);
  const problems = useMemo(() => lines.map((l) => editProblem(effectiveEdit(l, edits[l.id]))).filter((x): x is string => !!x), [lines, edits]);
  const pendingByPo = useMemo(() => {
    const m = new Map<string, PendingPoChange[]>();
    for (const c of q.data?.pendingPoChanges ?? []) m.set(c.poId, [...(m.get(c.poId) ?? []), c]);
    return m;
  }, [q.data]);

  const stockByLine = useProjectLineStock(q.data?.sos.map((x) => x.docNo) ?? []);

  if (q.error && !q.data) return <p role="alert" style={{ fontSize: 14, color: WS.red }}>The sales order lines could not be loaded: {q.error}</p>;
  if (!q.data) return <BetaLoading label="Loading PO" />;
  const d = q.data;
  const editable = p.canWrite && editing;
  /* The description is enough: no SKU column (owner, 17 Nov 2026). */
  const columns = (d.finance ? order : order.filter((c) => c !== "amount")).filter((c) => c !== "sku");
  const toggle = (key: string): void => setClosed((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const setEdit = (id: string, patch: Partial<LineEdit>): void => setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }));
  const nextVo = (vo.data?.vos.length ?? 0) + 1;
  const voLabel = (i: number): string => `VO-${String(nextVo + i).padStart(2, "0")}`;
  const buy = lines.filter((l) => l.goesTo === "po");
  const needPo = buy.filter((l) => !l.plan.noPo && !l.pos.some((x) => x.poStatus !== "CANCELLED"));
  const canConfirmPo = can("scm.po_amendment.approve");

  /* Renovation contracts: a SKU or qty change raises one contract VO per contract (approved for you); options and
     remarks save on the line with no VO. */
  const contractSo = new Set(d.sos.filter((s) => s.renovation).map((s) => s.docNo));
  const raisesVo = (b: VoBatch): boolean => !contractSo.has(b.docNo) || contractLineEdits(b).length > 0;
  const voBatchesShown = batches.filter((b) => !contractSo.has(b.docNo));
  const batchTitle = (b: VoBatch): string => {
    if (!contractSo.has(b.docNo)) return `${voLabel(voBatchesShown.indexOf(b))} on ${b.docNo}`;
    return raisesVo(b) ? `New contract VO on ${b.docNo}` : `${b.docNo}: saved on the lines, no VO (nothing the customer pays for changes)`;
  };
  const anyVo = batches.some(raisesVo);
  const saveLabel = anyVo ? "Save & post to VO" : "Save";
  const save = async (): Promise<void> => {
    setSaving(true);
    const posted: PostedVo[] = [];
    for (const b of batches) {
      posted.push(contractSo.has(b.docNo) ? await postContractLines(b) : await postVo(b, `beta-lines-${p.projectId}-${b.docNo}-${Date.now()}`));
    }
    setSaving(false);
    setConfirming(false);
    const refused: Record<string, string> = {};
    for (const r of posted) if (r.refusal) refused[r.docNo] = r.refusal;
    setRefusals(refused);
    // Keep the edits of an order that refused, so they can be fixed; drop the applied ones.
    setEdits((e) => Object.fromEntries(Object.entries(e).filter(([id]) => refused[lines.find((l) => l.id === id)?.soDocNo ?? ""])));
    if (Object.keys(refused).length === 0) setEditing(false);
    setResult(posted);
    q.reload();
    vo.reload();
  };

  /* Starting and Ending go together, both or neither (owner, 2 Dec 2026): setting one on a line without the other gives
     it the same date to adjust, and clearing one clears the other. */
  const saveDate = async (l: ManagedLine, which: PlanDate, value: string): Promise<void> => {
    const other: PlanDate = which === "orderOn" ? "deliverOn" : "orderOn";
    const had = lineDates(l)[other] ?? null;
    const v = value || null;
    if (!(await saveOneDate(l, which, v))) return;
    if ((v ? !had : had) && dateSettable(l, other, d.plansReady)) await saveOneDate(withDate(l, which, v), other, v);
    q.reload();
  };

  const saveOneDate = async (l: ManagedLine, which: PlanDate, v: string | null): Promise<boolean> => {
    const dates = lineDates(l);
    setBusyKey(`${l.id}:${which}`);
    try {
      if (which === "deliverOn" && dates.fromPo) {
        await linesApi.setPoLineDelivery(dates.fromPo.poId, dates.fromPo.poLineId, v);
        patchLines(new Set([l.id]), (x) => withDate(x, which, v));
      } else {
        await linesApi.savePlan(p.projectId, l.id, { [which]: v });
        patchLines(new Set([l.id]), (x) => withDate(x, which, v));
      }
      return true;
    } catch (e) {
      p.onError(refusalText(e));
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  /** One date for every line of a band, and the other date on the lines that lack it (or had it, when clearing). */
  const saveGroupDate = async (key: string, label: string, group: readonly ManagedLine[], which: PlanDate, value: string): Promise<void> => {
    const other: PlanDate = which === "orderOn" ? "deliverOn" : "orderOn";
    const v = value || null;
    const partners = group.filter((l) => (v ? !lineDates(l)[other] : !!lineDates(l)[other]) && dateSettable(l, other, d.plansReady));
    // One refresh after both saves: a refresh between them answered with the first date only (2 Dec 2026).
    const first = await saveGroupOneDate(key, label, group, which, value);
    const second = partners.length ? await saveGroupOneDate(key, label, partners.map((l) => withDate(l, which, v)), other, value) : null;
    const said = [first, second].filter((x): x is { ok: boolean; text: string } => x !== null);
    if (said.length === 0) return;
    const text = said.map((x) => x.text).join(" ");
    if (said.every((x) => x.ok)) p.onDone(text);
    else { q.reload(); p.onError(text); }
  };

  /** One date for every line of a band, through each line's own save path; a refusal on one line does not stop the rest. */
  const saveGroupOneDate = async (key: string, label: string, group: readonly ManagedLine[], which: PlanDate, value: string): Promise<{ ok: boolean; text: string } | null> => {
    const v = value || null;
    const targets = groupDateTargets(group, which, v, d.plansReady);
    // Lines whose date cannot move from here, and differ from the new one: named in the result with the reason.
    const fixed = group.filter((l) => !dateSettable(l, which, d.plansReady) && (lineDates(l)[which] ?? null) !== v);
    const what = which === "orderOn" ? "Starting date" : "Ending date";
    const fixedText = fixed.length ? ` Not changed here: ${fixed.map((l) => `${l.itemCode} (${dateFixedReason(l, which, d.plansReady)})`).join("; ")}.` : "";
    if (targets.length === 0) return fixed.length ? { ok: false, text: `${what} of ${label} not changed.${fixedText}` } : null;
    setBusyKey(`group:${key}:${which}`);
    const refusedLines: string[] = [];
    const saved = new Set<string>();
    let firstReason: string | null = null;
    // The lines show the new date at once; a refused line comes back with the reload below.
    patchLines(new Set(targets.map((l) => l.id)), (x) => withDate(x, which, v));
    const onPo = which === "deliverOn" ? targets.filter((l) => lineDates(l).fromPo) : [];
    const planned = targets.filter((l) => !onPo.includes(l));
    if (planned.length) {
      try {
        const r = await linesApi.savePlans(p.projectId, planned.map((l) => l.id), { [which]: v });
        r.saved.forEach((id) => saved.add(id));
        for (const x of r.refused) { refusedLines.push(x.itemCode); firstReason ??= x.reason; }
      } catch (e) {
        refusedLines.push(...planned.map((l) => l.itemCode));
        firstReason ??= refusalText(e);
      }
    }
    const queue = [...onPo];
    const worker = async (): Promise<void> => {
      for (let l = queue.shift(); l; l = queue.shift()) {
        const po = lineDates(l).fromPo!;
        try {
          await linesApi.setPoLineDelivery(po.poId, po.poLineId, v);
          saved.add(l.id);
        } catch (e) {
          refusedLines.push(l.itemCode);
          firstReason ??= refusalText(e);
        }
      }
    };
    // Two at a time: each PO line is its own request, and the database pool is small (3 Nov 2026).
    await Promise.all([worker(), worker()]);
    setBusyKey(null);
    const done = saved.size;
    // The caller says it once both dates are saved; onDone refreshes every Beta query, this list included.
    if (refusedLines.length === 0 && fixed.length === 0) return { ok: true, text: `${what} ${v ? dayMonthYear(v) : "cleared"} on ${done} line${done === 1 ? "" : "s"} of ${label}.` };
    const refusedText = refusedLines.length ? ` Not set on ${refusedLines.join(", ")}: ${firstReason}` : "";
    return { ok: false, text: `${what} ${v ? dayMonthYear(v) : "cleared"} on ${done} of ${group.length} lines of ${label}.${refusedText}${fixedText}` };
  };


  /* The supplier and receiving warehouse of a line still waiting for its PO (owner, 17 Nov 2026: picked here again, MRP
     follows). They save as they are picked, like the dates. */
  const saveSupplier = async (l: ManagedLine, supplierId: string): Promise<void> => {
    if (!supplierId || supplierId === l.supplierId) return;
    setBusyKey(`${l.id}:supplier`);
    try { await linesApi.saveSupplier(p.projectId, l.id, supplierId); q.reload(); } catch (e) { p.onError(refusalText(e)); } finally { setBusyKey(null); }
  };
  const saveWarehouse = async (l: ManagedLine, warehouseId: string): Promise<void> => {
    if (!warehouseId || warehouseId === l.warehouseId) return;
    setBusyKey(`${l.id}:warehouse`);
    try { await linesApi.saveWarehouse(p.projectId, l.id, warehouseId); q.reload(); } catch (e) { p.onError(refusalText(e)); } finally { setBusyKey(null); }
  };

  const setNoPo = async (l: ManagedLine, noPo: boolean): Promise<void> => {
    setBusyKey(`${l.id}:noPo`);
    try { await linesApi.savePlan(p.projectId, l.id, { noPo }); q.reload(); } catch (e) { p.onError(refusalText(e)); } finally { setBusyKey(null); }
  };

  const confirmPo = async (c: PendingPoChange): Promise<void> => {
    setBusyKey(`po:${c.id}`);
    try { await linesApi.confirmPoChange(c.id); p.onDone(`${c.poNumber} change approved; the PO now follows ${c.voLabel ?? "the VO"}.`); q.reload(); }
    catch (e) { p.onError(refusalText(e)); }
    finally { setBusyKey(null); }
  };

  /* The sales order's own PDF, one file per order of the project, laid out as the tab shows it: by category or by area,
     in the order the bands were dragged to (owner, 17 Nov 2026). The timetable is the same PDF with each line's
     processing and delivery dates where the unit price and discount go. */
  const shownRooms = (): SoPrintRooms => ({
    order: tree.map((c) => c.label),
    byItem: Object.fromEntries(tree.flatMap((c) => c.subs.flatMap((sub) => sub.items.map((l) => [l.id, c.label])))),
  });
  const exportPdf = async (timetable: boolean): Promise<void> => {
    setExporting(true);
    try {
      const dates = timetable ? Object.fromEntries(lines.map((l) => [l.id, { orderOn: l.plan.orderOn, deliverOn: l.plan.deliverOn }])) : undefined;
      const itemOrder = tree.flatMap((c) => c.subs.flatMap((sub) => sub.items.map((l) => l.id)));
      await downloadSoPdfs(d.sos, { rooms: shownRooms(), roomsAreSections: view === "area", itemOrder, timetable: dates });
    } catch (e) { p.onError(refusalText(e)); } finally { setExporting(false); }
  };

  const changedCount = batches.reduce((n, b) => n + b.lines.length, 0);
  const bandDates = (key: string, label: string, group: readonly ManagedLine[]): BandDates => ({
    lines: group, editable,
    settable: { orderOn: group.some((l) => dateSettable(l, "orderOn", d.plansReady)), deliverOn: group.some((l) => dateSettable(l, "deliverOn", d.plansReady)) },
    busy: { orderOn: busyKey === `group:${key}:orderOn`, deliverOn: busyKey === `group:${key}:deliverOn` },
    label,
    save: (w, v) => void saveGroupDate(key, label, group, w, v),
  });

  const deliveries = site.data?.deliveries ?? [];
  const cell = (l: ManagedLine): RowCtx => ({
    l, projectId: p.projectId, hideArea: view === "area", edit: edits[l.id], editable: editable && l.voLocked, contract: contractSo.has(l.soDocNo), finance: d.finance, today: p.today, plansReady: d.plansReady, busyKey,
    refusal: edits[l.id] ? refusals[l.soDocNo] ?? null : null, pending: l.pos.flatMap((x) => pendingByPo.get(x.poId) ?? []),
    setEdit: (patch) => setEdit(l.id, patch), openMaterials: () => setMaterialsOf(l), pickVariants: () => setVarying(l), saveDate: (w, v) => void saveDate(l, w, v), setNoPo: (v) => void setNoPo(l, v),
    saveSupplier: (id) => void saveSupplier(l, id), suppliers: d.suppliers ?? [], saveWarehouse: (id) => void saveWarehouse(l, id), warehouses: d.warehouses ?? [],
    stock: stockByLine.get(l.id),
    grDocs: lineDocs(l.id, deliveries, "goods_received"), doDocs: lineDocs(l.id, deliveries, "delivery_order"), openDoc,
  });

  return (
    <>
      <style>{DATE_CSS}</style>
      {dragItem && ghostAt && (
        <div aria-hidden="true" style={{
          position: "fixed", left: ghostAt.x + 14, top: ghostAt.y - 14, zIndex: 1000, pointerEvents: "none",
          background: BETA.surface, border: `1px solid ${BETA.accent}`, borderRadius: 8, padding: "6px 10px",
          boxShadow: BETA.shadowPop, fontSize: 13, fontWeight: 600, color: BETA.accentInk, maxWidth: 320,
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "flex", alignItems: "center", gap: 6,
        }}>
          <GripVertical size={14} aria-hidden="true" />{dragItem.label}
        </div>
      )}
      <WsPageHead
        title="SO"
        sub={editing
          ? "Editing. Change a yellow field, then Save. Options and remarks just save, and dates save as you set them. A SKU or qty changes through a VO. A PO's own date is changed in the PO: click its number."
          : "Every line of the sales order, after VOs."}
        right={(
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {p.canWrite && lines.length > 0 && !editing && (
              <button type="button" style={btnStyle("dark", "sm")} onClick={() => { setEditing(true); setResult(null); }}><Pencil size={14} aria-hidden="true" />Edit</button>
            )}
            {p.canWrite && (photos.data?.docs.pos.length ?? 0) > 0 && (
              <button type="button" style={btnStyle("outline", "sm")} onClick={() => setUploading({ kind: "po", id: photos.data?.docs.pos[0]?.id ?? "" })}><Camera size={14} aria-hidden="true" />Upload photos</button>
            )}
            {d.sos.length > 0 && <button type="button" style={btnStyle("outline", "sm")} disabled={exporting} onClick={() => void exportPdf(false)}><FileDown size={14} aria-hidden="true" />{exporting ? "Exporting..." : "Export SO"}</button>}
            {d.sos.length > 0 && <button type="button" style={btnStyle("outline", "sm")} disabled={exporting} onClick={() => void exportPdf(true)}
              title="The SO's lines with their processing and delivery dates, laid out as shown here"><FileDown size={14} aria-hidden="true" />Export timetable</button>}
          </span>
        )}
      />
      {d.categoryRestricted && <p style={{ margin: 0, fontSize: 13, color: BETA.muted }}>Some categories are hidden for your role.</p>}
      {d.sos.map((s) => <ProductionOrderChips key={s.docNo} soDocNo={s.docNo} label="Production orders" />)}
      {lines.length > 0 && (
        <div role="group" aria-label="Group the lines" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <WsFilterPill on={view === "category"} onClick={() => setView("category")}>By category</WsFilterPill>
          <WsFilterPill on={view === "area"} onClick={() => setView("area")}>By area</WsFilterPill>
        </div>
      )}
      <WsStats>
        <WsStat label="Lines" value={lines.length} meta={`${buy.length} we buy`} />
        <WsStat label="Need a PO" value={needPo.length} meta={needPo.length ? "No PO yet" : "All ordered"} tone={needPo.length ? WS.amber : WS.green} />
        <WsStat label="Goods received" value={`${buy.filter((l) => l.gr === "yes").length} of ${buy.length}`} meta="Lines fully received" />
        <WsStat label="Delivered (DO)" value={`${lines.filter((l) => l.do === "yes").length} of ${lines.length}`} meta="Lines fully delivered" />
      </WsStats>

      {d.pendingPoChanges.length > 0 && (
        <div role="status" style={{ border: `1px solid ${TONES.amber.line}`, background: TONES.amber.soft, borderRadius: 10, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
          {d.pendingPoChanges.map((c) => (
            <div key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", color: WS.amber, fontSize: 14 }}>
              <AlertTriangle size={16} aria-hidden="true" />
              <span style={{ flex: "1 1 260px" }}>
                <b>{c.poNumber}: PO change waiting for approval.</b> {c.voLabel ?? "A VO"} changed a line on this PO; the PO stays as it was until the change is approved.
              </span>
              <Link to={`/scm/po-amendments/${c.id}`} style={btnStyle("outline", "sm")}>Open {c.amendmentNo}</Link>
              {canConfirmPo ? (
                <button type="button" style={btnStyle("amber", "sm")} disabled={busyKey === `po:${c.id}`} onClick={() => void confirmPo(c)}>
                  {busyKey === `po:${c.id}` ? "Approving..." : "Approve PO change"}
                </button>
              ) : <WsBadge tone={TONE_WAIT} size={12}>Waiting for PO approval</WsBadge>}
            </div>
          ))}
        </div>
      )}

      {result && <SaveResult posted={result} onClose={() => setResult(null)} />}
      {d.sos.some((s) => !s.voLocked) && (
        <p style={{ margin: 0, fontSize: 13, color: WS.text2 }}>A draft order's lines are changed on the order itself; they show here read only until it is confirmed.</p>
      )}

      {hand.moved && (
        <button type="button" onClick={hand.reset} title="Order every category, subcategory and line by processing date again" style={{ ...btnStyle("outline", "sm"), alignSelf: "flex-end" }}>Back to date order</button>
      )}
      {(moved || Object.keys(widths).length > 0) && (width === 0 || width >= TABLE_MIN) && (
        <button type="button" onClick={() => { setOrder(null); setWidths(null); }} style={{ ...btnStyle("outline", "sm"), alignSelf: "flex-end" }}>Reset columns</button>
      )}

      <div ref={wrapRef} style={{ width: "100%", minWidth: 0 }}>
        {tree.length === 0 ? <WsEmpty>{d.categoryRestricted ? "No lines you can see for this project." : <>No sales order yet. Make a quotation for this project and convert it. <Link to={`/scm/renovation/quotations/new?projectId=${p.projectId}`}>New Quotation</Link></>}</WsEmpty>
          : width === 0 || width >= TABLE_MIN ? (
            <div role="region" aria-label="Sales order lines" style={{ border: `1px solid ${BETA.line}`, borderRadius: 10, overflow: "hidden", background: BETA.surface }}>
              <table ref={tableRef} onPointerLeave={() => { setDragging(null); setDropOn(null); setDragItem(null); setDropKey(null); }} style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse" }}>
                <colgroup>{columns.map((c) => <col key={c} style={{ width: `${shownWidth(c)}%` }} />)}</colgroup>
                <thead>
                  <tr>
                    {columns.map((c, ci) => (
                      <th key={c} title={`${COLUMN_HEAD[c].title ?? COLUMN_HEAD[c].label} (drag to move)`}
                        onPointerDown={(ev) => { ev.preventDefault(); setDragging(c); }}
                        onPointerEnter={() => { if (dragging) setDropOn(c); }}
                        onPointerUp={() => { if (dragging) setOrder(moveColumn(order, dragging, c)); setDragging(null); setDropOn(null); }}
                        style={{ ...headStyle, position: "relative", overflow: "visible", ...(COLUMN_HEAD[c].right ? { textAlign: "right" as const } : {}), cursor: dragging ? "grabbing" : "grab", userSelect: "none", touchAction: "none", boxShadow: dropOn === c && dragging !== c ? `inset 2px 0 0 ${WS.tealLine}` : undefined, opacity: dragging === c ? 0.5 : 1 }}>
                        {COLUMN_HEAD[c].label}
                        {ci < columns.length - 1 && (
                          <span role="separator" aria-orientation="vertical" aria-label={`Resize ${COLUMN_HEAD[c].label}`} title="Drag to make this column wider or narrower"
                            onPointerDown={(ev) => startResize(ev, c)}
                            style={{ position: "absolute", top: 0, right: -3, width: 7, height: "100%", cursor: "col-resize", zIndex: 1, touchAction: "none" }} />
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="stag">
                  {tree.map((c, ci) => {
                    const open = !closed.has(c.key);
                    const band = bandOf.get(c.key) ?? BANDS[ci % BANDS.length];
                    const catLines = c.subs.flatMap((s) => s.items);
                    const subKeys = c.subs.map((sub) => sub.key);
                    return [
                      <Band key={c.key} band={band} label={c.label} hint={catHint(catLines, d.finance)} open={open} onToggle={() => toggle(c.key)} columns={columns}
                        dates={bandDates(c.key, c.label, catLines)} drag={dragProps("cat", c.key, "", tree.map((x) => x.key), c.label)} />,
                      ...(open ? c.subs.flatMap((sub) => [
                        ...(view === "category" && sub.label
                          ? [<SubRow key={`sub:${sub.key}`} label={sub.label} count={sub.items.length} columns={columns} band={band}
                              dates={bandDates(`sub:${sub.key}`, `${c.label} - ${sub.label}`, sub.items)} drag={dragProps("sub", sub.key, c.key, subKeys, sub.label)} />]
                          : []),
                        ...sub.items.map((l) => <LineRow key={l.id} {...cell(l)} columns={columns} drag={dragProps("line", l.id, sub.key, sub.items.map((x) => x.id), l.description)} />),
                      ]) : []),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <ul aria-label="Sales order lines" style={{ listStyle: "none", margin: 0, padding: 0, border: `1px solid ${BETA.line}`, borderRadius: 10, overflow: "hidden", background: BETA.surface }}>
              {tree.map((c, ci) => {
                const band = bandOf.get(c.key) ?? BANDS[ci % BANDS.length];
                const open = !closed.has(c.key);
                return (
                  <li key={c.key}>
                    <button type="button" aria-expanded={open} onClick={() => toggle(c.key)}
                      style={{ width: "100%", border: 0, borderLeft: `4px solid ${band[0]}`, borderBottom: `1px solid ${BETA.line}`, background: band[1], color: band[2], padding: "8px 12px", font: "inherit", fontWeight: 700, fontSize: 15, cursor: "pointer", display: "flex", gap: 6, alignItems: "center", textAlign: "left" }}>
                      {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                      <span style={{ flex: 1, ...ellipsis }}>{c.label} ({c.count})</span>
                    </button>
                    {open && (
                      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                        <li style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, padding: "6px 12px", borderBottom: `1px solid ${WS.rowLine}`, background: band[1] }}>
                          {(["orderOn", "deliverOn"] as const).map((w) => (
                            <span key={w} style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                              <span style={metaStyle}>{w === "orderOn" ? "Starting (all lines)" : "Ending (all lines)"}</span>
                              <GroupDate g={bandDates(c.key, c.label, c.subs.flatMap((s) => s.items))} which={w} />
                            </span>
                          ))}
                        </li>
                        {c.subs.flatMap((sub) => [
                          ...(view === "category" && sub.label ? [
                            <li key={`sub:${sub.key}`} style={{ padding: "6px 12px", borderBottom: `1px solid ${WS.rowLine}`, display: "flex", flexDirection: "column", gap: 4 }}>
                              <span style={{ fontSize: 12.5, fontWeight: 600, color: band[2] }}>{sub.label}</span>
                              <span style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                                {(["orderOn", "deliverOn"] as const).map((w) => (
                                  <span key={w} style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                                    <span style={metaStyle}>{w === "orderOn" ? `Starting (${sub.label})` : `Ending (${sub.label})`}</span>
                                    <GroupDate g={bandDates(`sub:${sub.key}`, `${c.label} - ${sub.label}`, sub.items)} which={w} />
                                  </span>
                                ))}
                              </span>
                            </li>,
                          ] : []),
                          ...sub.items.map((l) => <LineCard key={l.id} {...cell(l)} />),
                        ])}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      </div>

      {editing && (
        <div style={{ position: "sticky", bottom: 0, zIndex: 5, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end", padding: "10px 12px", background: BETA.surface, border: `1px solid ${EDIT_LINE}`, borderRadius: 10, boxShadow: "0 -2px 10px rgba(0,0,0,.06)" }}>
          <span style={{ flex: "1 1 200px", fontSize: 14 }}>
            {changedCount > 0 ? `${changedCount} line${changedCount === 1 ? "" : "s"} changed` : "Editing: no line changed yet."}
            {problems.length > 0 && <span style={{ color: WS.red }}> · {problems[0]}</span>}
          </span>
          {changedCount > 0
            ? <button type="button" style={btnStyle("outline", "md")} onClick={() => { setEdits({}); setRefusals({}); setEditing(false); }}>Discard</button>
            : <button type="button" style={btnStyle("outline", "md")} onClick={() => { setRefusals({}); setEditing(false); }}>Done</button>}
          {/* One way out at a time (owner, 11 Nov 2026): nothing changed is Done; a change is Save or Discard. */}
          {changedCount > 0 && (
            <button type="button" style={btnStyle("teal", "md")} disabled={problems.length > 0} onClick={() => setConfirming(true)}>
              {saveLabel}{voBatchesShown.length > 0 ? ` (${voBatchesShown.map((_, i) => voLabel(i)).join(", ")})` : ""}
            </button>
          )}
        </div>
      )}

      {confirming && (
        <WsDialog
          title={saveLabel}
          sub={anyVo ? "These changes apply to the sales order now. No approval is needed; the VO keeps the record." : "These changes save on the order's lines now."}
          onClose={() => { if (!saving) setConfirming(false); }}
          wide
          footer={(
            <>
              <button type="button" style={btnStyle("outline")} disabled={saving} onClick={() => setConfirming(false)}>Back</button>
              <button type="button" style={btnStyle("teal")} disabled={saving} onClick={() => void save()}>{saving ? "Saving..." : saveLabel}</button>
            </>
          )}
        >
          {batches.map((b) => (
            <div key={b.docNo} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontWeight: 700 }}>{batchTitle(b)}</div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
                {lines.filter((l) => l.soDocNo === b.docNo).map((l) => {
                  const e = effectiveEdit(l, edits[l.id]);
                  if (!e) return null;
                  const after = amountAfter(l, e);
                  return (
                    <li key={l.id}>
                      <b>{l.itemCode}</b> {l.description}: {editWords(l, e).join("; ")}
                      {d.finance && after !== null && l.amountSen !== null && after !== l.amountSen && (
                        <span style={{ color: WS.text2 }}> · amount {money(l.amountSen)} {"->"} {money(after)}</span>
                      )}
                      {l.pos.some((x) => x.poStatus !== "CANCELLED") && (e.qty !== undefined || e.itemCode || e.colour !== undefined || e.variants !== undefined) && (
                        <div style={{ ...metaStyle, color: WS.amber }}>
                          {!contractSo.has(l.soDocNo)
                            ? "On a PO: the PO itself changes only after the PO change is approved."
                            : e.variants !== undefined
                              ? "On a PO: the line saves with the new variants, no VO, and its PO line is flagged for purchasing to tell the supplier."
                              : "On a PO: the PO line is flagged for purchasing to change; the PO itself does not change by itself."}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </WsDialog>
      )}
      {uploading && photos.data && (
        <PhotoUploadDialog projectId={p.projectId} initial={uploading} areas={site.data?.areas ?? []} docs={photos.data.docs} tasks={photos.data.tasks}
          onClose={() => setUploading(null)} onDone={(t) => { setUploading(null); p.onDone(t); photos.reload(); q.reload(); }} />
      )}
      {varying && <VariantDialog {...cell(varying)} onClose={() => setVarying(null)} />}
      {materialsOf && (
        <BetaLineMaterials projectId={p.projectId} line={materialsOf} canEdit={p.canWrite && !materialsOf.materialsClosedBy} onClose={() => setMaterialsOf(null)}
          onSaved={() => { setMaterialsOf(null); q.reload(); }} />
      )}
    </>
  );
}

function catHint(items: readonly ManagedLine[], finance: boolean): string {
  const onPo = items.filter((l) => l.pos.some((x) => x.poStatus !== "CANCELLED")).length;
  const total = items.reduce((s, l) => s + (l.amountSen ?? 0), 0);
  return [`${items.length} line${items.length === 1 ? "" : "s"}`, `${onPo} on PO`, finance ? money(total) : null].filter(Boolean).join(" · ");
}

/** What a band needs to show and set its lines' dates. */
interface BandDates {
  lines: readonly ManagedLine[];
  editable: boolean;
  settable: Record<PlanDate, boolean>;
  busy: Record<PlanDate, boolean>;
  label: string;
  save: (which: PlanDate, value: string) => void;
}

/** A band's date: the one its lines share or "Mixed"; in edit mode a control that sets every line's date. */
function GroupDate({ g, which }: { g: BandDates; which: PlanDate }): ReactElement | null {
  const v = groupDate(g.lines, which);
  const what = which === "orderOn" ? "Starting date" : "Ending date";
  /* Lines with different dates show their span ("24 Oct - 2 Nov"), not a bare "Mixed" (owner, 24 Oct 2026). */
  const r = groupRange(g.lines, which);
  const span = r.from && r.to ? (r.from === r.to ? dayMonth(r.from) : `${dayMonth(r.from)} - ${dayMonth(r.to)}`) : null;
  const spanText = span ? `${span}${r.unset > 0 ? `, ${r.unset} not set` : ""}` : "Not set";
  const spanTitle = `${what}s of ${g.label} differ: ${span ?? "none set"}${r.unset > 0 ? `; ${r.unset} line${r.unset === 1 ? "" : "s"} not set` : ""}`;
  if (g.editable && g.settable[which]) {
    return (
      <DateControl value={v === "mixed" ? null : v} placeholder={v === "mixed" ? spanText : "Set for all"} busy={g.busy[which]}
        label={`${what} for every line of ${g.label}`} title={v === "mixed" ? `${spanTitle}. Pick a date to give every line the same one.` : `Pick a date to set it on every line of ${g.label}`} onSave={(x) => g.save(which, x)} />
    );
  }
  if (v === null) return null;
  return <span title={v === "mixed" ? spanTitle : `${what}: every line`} style={{ display: "block", fontSize: 12, fontWeight: 600, color: v === "mixed" ? BETA.muted : WS.text2, ...ellipsis }}>{v === "mixed" ? spanText : dayMonthYear(v)}</span>;
}

interface BandDrag {
  dragging: boolean;
  /** The band the dragged one would land on. */
  target: boolean;
  /** Some band is being dragged. */
  active: boolean;
  onStart: () => void;
  onEnter: () => void;
  onDrop: () => void;
}

function Band({ band, label, hint, open, onToggle, columns, dates, drag }: { band: readonly [string, string, string]; label: string; hint: string; open: boolean; onToggle: () => void; columns: readonly PoColumn[]; dates: BandDates; drag?: BandDrag }): ReactElement {
  const Icon = open ? ChevronDown : ChevronRight;
  const td: CSSProperties = { padding: "0 6px", background: band[1], borderBottom: `1px solid ${BETA.line}`, verticalAlign: "middle", overflow: "hidden" };
  return (
    <tr onPointerEnter={drag?.onEnter} onPointerUp={drag?.active ? drag.onDrop : undefined}
      style={{ opacity: drag?.dragging ? 0.5 : 1, boxShadow: drag?.target ? `inset 0 3px 0 ${BETA.accent}` : undefined, cursor: drag?.active ? "grabbing" : undefined }}>
      {bandParts(columns).map((p, i) => p.kind === "orderOn" || p.kind === "deliverOn"
        ? <td key={i} style={td}><GroupDate g={dates} which={p.kind} /></td>
        : p.kind === "blank" ? <td key={i} colSpan={p.span} style={td} /> : (
      <td key={i} colSpan={p.span} style={{ ...td, padding: 0 }}>
        <div style={{ display: "flex", alignItems: "stretch", borderLeft: `4px solid ${band[0]}` }}>
        {drag && <Grip label={label} drag={drag} color={band[2]} />}
        <button type="button" aria-expanded={open} onClick={onToggle}
          style={{
            display: "flex", alignItems: "center", gap: 8, flex: "1 1 auto", minWidth: 0, minHeight: 38, overflow: "hidden", padding: drag ? "0 12px 0 4px" : "0 12px 0 8px", border: 0,
            background: "transparent", color: band[2], font: "inherit",
            fontSize: 15, fontWeight: 700, cursor: "pointer", textAlign: "left",
          }}>
          <Icon size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span style={{ flex: "1 1 auto", ...ellipsis }}>{label}</span>
          <span style={{ flex: "0 1 auto", fontSize: 12, fontWeight: 500, color: WS.text2, ...ellipsis }}>{hint}</span>
        </button>
        </div>
      </td>
      ))}
    </tr>
  );
}

interface RowCtx {
  projectId?: number;
  /** By area: the band already names the area, so the line does not repeat it (owner, 17 Nov 2026). */
  hideArea?: boolean;
  l: ManagedLine;
  edit: LineEdit | undefined;
  editable: boolean;
  /** A renovation contract's line: a SKU or qty change raises a contract VO, and keeps the line's price. */
  contract: boolean;
  finance: boolean;
  today: string;
  plansReady: boolean;
  busyKey: string | null;
  refusal: string | null;
  pending: PendingPoChange[];
  setEdit: (patch: Partial<LineEdit>) => void;
  openMaterials: () => void;
  pickVariants: () => void;
  saveDate: (which: PlanDate, value: string) => void;
  setNoPo: (v: boolean) => void;
  saveSupplier: (supplierId: string) => void;
  suppliers: ReadonlyArray<{ id: string; name: string }>;
  saveWarehouse: (warehouseId: string) => void;
  warehouses: ReadonlyArray<{ id: string; code: string; name: string }>;
  stock: SoLineCoverage | undefined;
  grDocs: LineDoc[];
  doDocs: LineDoc[];
  openDoc: (tab: DocTab, no: string) => void;
}

function changed(r: RowCtx): LineEdit | null {
  return effectiveEdit(r.l, r.edit);
}

function SkuCell(r: RowCtx): ReactElement {
  return <span title={r.l.itemCode} style={{ display: "block", fontFamily: "ui-monospace, monospace", fontSize: 12, ...ellipsis }}>{r.l.itemCode}</span>;
}

function RemarkControl(row: RowCtx): ReactElement | null {
  const [open, setOpen] = useState(false);
  const value = row.edit?.remark ?? row.l.remark ?? "";
  const moved = row.edit?.remark !== undefined && row.edit.remark.trim() !== (row.l.remark ?? "").trim();
  const wrapping: CSSProperties = { flex: "1 1 140px", minWidth: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" };
  if (!row.editable) return value ? <span title={value} style={{ ...metaStyle, ...wrapping }}>{value}</span> : null;
  if (open) {
    return (
      <span style={{ flex: "1 1 120px", minWidth: 0 }}>
        <GrowingTextarea autoFocus aria-label={`Remark for ${row.l.itemCode}`} placeholder="Remark" style={{ ...editInput, height: "auto", minHeight: 24, padding: "3px 6px", fontSize: 12 }}
          value={value} onChange={(event) => row.setEdit({ remark: event.target.value })} onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }} />
      </span>
    );
  }
  const link: CSSProperties = { border: 0, padding: 0, background: "transparent", font: "inherit", fontSize: 12, cursor: "pointer", textAlign: "left" };
  return value
    ? <button type="button" title={`Remark: ${value} (click to edit)`} onClick={() => setOpen(true)} style={{ ...link, ...wrapping, color: moved ? BETA.accentInk : WS.text2, fontWeight: moved ? 600 : 400 }}>"{value}"</button>
    : <button type="button" aria-label={`Add a remark to ${row.l.itemCode}`} onClick={() => setOpen(true)} style={{ ...link, ...ellipsis, color: BETA.accent, flex: "0 0 auto" }}>+ remark</button>;
}

function DescCell(r: RowCtx): ReactElement {
  const e = changed(r);
  const name = e?.pickedName ?? r.l.description;
  const meta = r.hideArea ? "" : r.l.area ?? "";
  const photos = linePhotoSet(r.l);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <span title={name} style={{ fontWeight: 600, fontSize: 13, ...ellipsis }}>{name}</span>
        {r.l.goesTo !== "po" && <span style={{ flexShrink: 0 }}><WsBadge tone={TONE_QUIET} size={10}>{r.l.goesTo === "client" ? "Client buys" : "Our works"}</WsBadge></span>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, minWidth: 0 }}>
        {meta && <span title={meta} style={{ ...metaStyle, flex: "0 1 auto", ...ellipsis }}>{meta}</span>}
        <RemarkControl {...r} />
      </div>
      <MaterialsLink r={r} />
      {r.projectId !== undefined && r.l.categoryCode === "BUILTIN" && <LineApprovedDrawings projectId={r.projectId} />}
      {photoCount(photos) > 0 && <LinePhotoThumbs photos={photos} label={r.l.description || r.l.itemCode} />}
      {r.refusal && <span role="alert" style={{ fontSize: 12, color: WS.red }}>Not saved: {r.refusal}</span>}
      {r.pending.map((c) => (
        <Link key={c.id} to={`/scm/po-amendments/${c.id}`} style={{ fontSize: 12, color: WS.amber, fontWeight: 600, ...ellipsis }}>
          {c.poNumber}: change from {c.voLabel ?? "a VO"} waiting for PO approval
        </Link>
      ))}
    </div>
  );
}

/** The line's raw materials, opened from its row: how many it has, or a way to add some while editing. */
function MaterialsLink({ r }: { r: RowCtx }): ReactElement | null {
  const n = r.l.materials?.length ?? 0;
  if (n === 0 && !(r.editable && !livePo(r.l))) return null;
  return (
    <button type="button" onClick={r.openMaterials} aria-label={`Raw materials of ${r.l.itemCode}`}
      style={{ alignSelf: "flex-start", background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 11.5, fontWeight: 600, color: BETA.accentInk }}>
      {n > 0 ? `Raw materials · ${n}` : "+ raw materials"}
    </button>
  );
}

/* The variants the SO line carries. In Edit mode a sofa's or bedframe's are picked with the SO line's own dropdowns,
   from the Maintenance master lists and the SKU's allowed options (owner, 2 Nov 2026); a line whose category has no
   variant options has nothing to pick and uses its remark. A renovation contract saves them on the line (a line a live
   PO buys is replaced by a contract VO); any other order raises its VO. */
function VariantCell(r: RowCtx): ReactElement {
  const e = changed(r);
  const cat = r.l.variantCategory ?? "";
  const shown = e?.variants ? buildVariantSummary(cat, variantsAfter(r.l, e.variants)) || r.l.variantText || "" : r.l.variantText ?? "";
  if (!r.editable || !hasVariantPickers(cat) || specLocked(r.l)) {
    return shown ? <span title={r.editable && specLocked(r.l) ? SPEC_LOCKED_NOTE : shown} style={{ display: "block", fontSize: 12.5, ...ellipsis }}>{shown}</span> : <span style={metaStyle}>-</span>;
  }
  return (
    <button type="button" onClick={r.pickVariants} aria-label={`Change variants of ${r.l.itemCode}`} title={shown ? `${shown} (click to change)` : "Pick variants"}
        style={{ ...editInput, width: "100%", display: "flex", alignItems: "center", gap: 4, cursor: "pointer", fontSize: 12, fontWeight: e?.variants ? 700 : 400, color: shown ? undefined : BETA.muted }}>
        <span style={{ flex: 1, textAlign: "left", ...ellipsis }}>{shown || "Pick variants"}</span><ChevronDown size={11} aria-hidden="true" style={{ flexShrink: 0 }} />
    </button>
  );
}

/** The SO line's variant pickers for this line; each pick goes into the line's edit, Done closes. */
function VariantDialog(r: RowCtx & { onClose: () => void }): ReactElement {
  const onPo = livePo(r.l);
  return (
    <WsDialog title={`Variants: ${r.l.itemCode}`} sub={r.l.description} onClose={r.onClose} wide
      footer={<button type="button" style={btnStyle("teal")} onClick={r.onClose}>Done</button>}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <RenovationVariantPicker category={r.l.variantCategory ?? ""} itemCode={r.l.itemCode} variants={variantsAfter(r.l, r.edit?.variants)}
          onPatch={(p) => r.setEdit({ variants: { ...r.edit?.variants, ...p } })} />
        {onPo && (
          <p style={{ margin: 0, fontSize: 13, color: WS.amber }}>
            {r.contract
              ? `${onPo.poNumber} already buys this line. The new variants save on the line, and the PO line is flagged for purchasing to tell the supplier.`
              : `${onPo.poNumber} already buys this line. The PO changes only after the PO change from the VO is approved.`}
          </p>
        )}
      </div>
    </WsDialog>
  );
}

function QtyCell(r: RowCtx): ReactElement {
  return <span>{r.l.qty}</span>;
}

function AmountCell(r: RowCtx): ReactElement {
  const e = changed(r);
  const after = amountAfter(r.l, e);
  if (r.l.amountSen === null) return <span>-</span>;
  const moved = after !== null && after !== r.l.amountSen;
  return (
    <span title={moved ? `Was ${money(r.l.amountSen)}` : undefined}
      style={{ display: "block", fontSize: 12.5, fontVariantNumeric: "tabular-nums", fontWeight: moved ? 700 : 400, color: moved ? BETA.accentInk : undefined, ...ellipsis }}>
      {money(after ?? r.l.amountSen)}
    </span>
  );
}

/* The native date input lies, transparent, over the compact date text, and its picker button is stretched over the
   whole input: a real click anywhere opens the browser's own picker. That works inside Property OS's frame too, where
   a script may not open the picker (showPicker is refused in a cross-origin frame). */
const DATE_CSS = `.bpo-date::-webkit-calendar-picker-indicator{position:absolute;inset:0;width:auto;height:auto;margin:0;padding:0;opacity:0;cursor:pointer}`;

/** A whole calendar date (a typed year is complete only at four digits starting 19 or 20). */
const fullDate = (v: string): boolean => /^(19|20)\d\d-\d\d-\d\d$/.test(v);

/** A date as compact text in a yellow edit field; clicking it opens the browser's date picker, and picking or clearing saves it. */
function DateControl({ value, label, title, placeholder = "Set date", busy, late = false, onSave }: {
  value: string | null; label: string; title?: string; placeholder?: string; busy: boolean; late?: boolean; onSave: (v: string) => void;
}): ReactElement {
  const face: CSSProperties = { ...editInput, display: "flex", alignItems: "center", width: "100%", fontSize: 12, height: 26, minHeight: 26, ...(late ? { borderColor: WS.red, color: WS.red, fontWeight: 600 } : value ? {} : { color: BETA.muted }), ...ellipsis };
  return (
    <span style={{ position: "relative", display: "block", minWidth: 0, flexShrink: 0 }} title={title ?? (late ? `${label}: late` : label)}>
      <span aria-hidden="true" style={face}>{busy ? "Saving..." : value ? dayMonthYear(value) : placeholder}</span>
      <input type="date" className="bpo-date" aria-label={label} disabled={busy} defaultValue={value ?? ""} key={value ?? ""}
        onChange={(ev) => {
          const v = ev.target.value;
          if ((v || null) !== (value ?? null) && (v === "" || fullDate(v))) onSave(v);
        }}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: 0, padding: 0, margin: 0 }} />
    </span>
  );
}

function DateButton({ r, which, value, label, late }: { r: RowCtx; which: PlanDate; value: string | null; label: string; late: boolean }): ReactElement {
  return <DateControl value={value} label={`${label} for ${r.l.itemCode}`} busy={r.busyKey === `${r.l.id}:${which}`} late={late} onSave={(v) => r.saveDate(which, v)} />;
}

function DateText({ value, late, title }: { value: string | null; late: boolean; title?: string }): ReactElement {
  return <span title={title} style={{ display: "block", fontSize: 12.5, fontVariantNumeric: "tabular-nums", ...(late ? { color: WS.red, fontWeight: 600 } : value ? {} : { color: BETA.muted }), ...ellipsis }}>{value ? dayMonthYear(value) : "-"}</span>;
}

/** When to place the order: the line's own date, before and after a PO exists. */
function ProcessingCell({ r }: { r: RowCtx }): ReactElement {
  const d = lineDates(r.l);
  const late = lineLate(r.l, r.today) === "order";
  if (r.editable && dateSettable(r.l, "orderOn", r.plansReady)) return <DateButton r={r} which="orderOn" value={d.orderOn} label="Starting date" late={late} />;
  return <FixedDate r={r} which="orderOn" value={d.orderOn} late={late} />;
}

/** When to deliver: the PO line's effective delivery date once a PO holds the line (changed on the PO), else the
    line's own. A date a supplier revised is shown but changed on the PO itself. */
function DeliveryCell({ r }: { r: RowCtx }): ReactElement {
  const d = lineDates(r.l);
  const late = lineLate(r.l, r.today) === "deliver";
  const revised = d.fromPo?.supplierRevised ? `Supplier's revised date on ${d.fromPo.poNumber}; change it on the PO` : undefined;
  if (r.editable && dateSettable(r.l, "deliverOn", r.plansReady)) {
    return <DateButton r={r} which="deliverOn" value={d.deliverOn} label={d.fromPo ? `Ending date (delivery on ${d.fromPo.poNumber})` : "Ending date"} late={late} />;
  }
  return <FixedDate r={r} which="deliverOn" value={d.deliverOn} late={late} title={revised ?? (d.fromPo ? `Ending date (delivery on ${d.fromPo.poNumber})` : undefined)} />;
}

/** A date that cannot be set here. In Edit mode it says why under the date, so a band that skipped it is understood. */
function FixedDate({ r, which, value, late, title }: { r: RowCtx; which: PlanDate; value: string | null; late: boolean; title?: string }): ReactElement {
  const why = r.editable ? dateFixedReason(r.l, which, r.plansReady) : null;
  if (!why) return <DateText value={value} late={late} title={title} />;
  return (
    <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }} title={`Not set here: ${why}`}>
      <DateText value={value} late={late} />
      <span style={{ ...metaStyle, fontSize: 11, ...ellipsis }}>{why.split(":")[0]}</span>
    </span>
  );
}

/** The PO number with its date under it, as the GR and DO cells beside it: changed in the PO's own editor, which the number
    opens from Edit mode. No PO yet: "-" (and, in edit mode, whether the line needs one). */
function PoCell({ r }: { r: RowCtx }): ReactElement {
  const po = livePo(r.l);
  if (po) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1, minWidth: 0 }} title={`${po.poNumber}${po.poDate ? `, PO date ${dayMonthYear(po.poDate)}` : ""}`}>
        <Link to={`/scm/purchase-orders/${po.poId}${r.editable ? "?edit=1" : ""}`} style={{ fontSize: 12, fontWeight: 600, maxWidth: "100%", ...ellipsis }}>{po.poNumber}</Link>
        <span style={{ fontSize: 11, color: BETA.muted }}>{dayMonth(po.poDate)}</span>
      </div>
    );
  }
  if (r.editable && r.plansReady) {
    return (
      <label title="This line needs no PO" style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 12, color: WS.text2, ...ellipsis }}>
        <input type="checkbox" checked={r.l.plan.noPo} disabled={r.busyKey === `${r.l.id}:noPo`} onChange={(ev) => r.setNoPo(ev.target.checked)} style={{ margin: 0, flexShrink: 0 }} />No PO
      </label>
    );
  }
  return <span style={metaStyle}>{r.l.plan.noPo ? "No PO" : "-"}</span>;
}

function linePhotoSet(l: ManagedLine): LinePhotoSet {
  return {
    so: l.photoKeys.length ? { docNo: l.soDocNo, itemId: l.id, keys: l.photoKeys } : null,
    po: l.pos.filter((x) => x.photoKeys.length > 0).map((x) => ({ poId: x.poId, poLineId: x.poLineId, poNumber: x.poNumber, keys: x.photoKeys })),
    sku: l.skuPhotos,
  };
}

function grState(l: ManagedLine): "yes" | "part" | "no" | null {
  return l.goesTo !== "po" && l.pos.length === 0 ? null : l.gr;
}

/** The line's stock, from the same coverage and the same pill as the sales order page. */
function StockCell({ r }: { r: RowCtx }): ReactElement {
  const c = r.stock;
  const inFull = r.l.do === "yes";
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 1 }} title={c?.coverage_po ? `Incoming ${c.coverage_po}${c.coverage_eta ? `, ${c.coverage_eta}` : ""}` : undefined}>
      <SoStockPill line={{ item_group: r.l.itemGroup, delivered_qty: inFull ? r.l.qty : 0, remaining_qty: inFull ? 0 : r.l.qty, stock_state: c?.stock_state ?? null,
        stock_status_effective: (c?.stock_status_effective ?? null) as "READY" | "PARTIAL" | "PENDING" | null, non_selling_warehouse: c?.non_selling_warehouse ?? null }} />
      {!inFull && c?.stock_state === "po" && c.coverage_eta && <span style={{ fontSize: 11, color: BETA.muted, whiteSpace: "nowrap" }}>Arrives {dayMonth(c.coverage_eta)}</span>}
    </span>
  );
}

const LINE_CELLS: Record<PoColumn, (r: RowCtx) => ReactElement> = {
  sku: (r) => <SkuCell {...r} />, desc: (r) => <DescCell {...r} />, variants: (r) => <VariantCell {...r} />, qty: (r) => <QtyCell {...r} />, amount: (r) => <AmountCell {...r} />,
  orderOn: (r) => <ProcessingCell r={r} />, deliverOn: (r) => <DeliveryCell r={r} />, supplier: (r) => <SupplierCell r={r} />, warehouse: (r) => <WarehouseCell r={r} />,
  stock: (r) => <StockCell r={r} />, po: (r) => <PoCell r={r} />,
  gr: (r) => <DocCell docs={r.grDocs} state={grState(r.l)} tab="gr" open={r.openDoc} />, do: (r) => <DocCell docs={r.doDocs} state={r.l.do} tab="do" open={r.openDoc} />,
};

function LineRow(r: RowCtx & { columns: readonly PoColumn[]; drag?: BandDrag }): ReactElement {
  const touched = changed(r) !== null;
  const drag = r.drag;
  return (
    <tr onPointerEnter={drag?.onEnter} onPointerUp={drag?.active ? drag.onDrop : undefined}
      style={{ opacity: r.l.goesTo === "client" ? 0.75 : drag?.dragging ? 0.5 : 1, background: touched ? TONES.amber.soft : undefined, boxShadow: drag?.target ? `inset 0 3px 0 ${BETA.accent}` : undefined }}>
      {r.columns.map((c, i) => (
        <td key={c} style={{ ...cellStyle, paddingLeft: i === 0 ? (drag ? 2 : 12) : cellStyle.paddingLeft, textAlign: COLUMN_HEAD[c].right ? "right" : undefined }}>
          {i === 0 && drag ? (
            <div style={{ display: "flex", alignItems: "flex-start", gap: 2, minWidth: 0 }}>
              <Grip label={r.l.description} drag={drag} color={BETA.muted} />
              <div style={{ flex: "1 1 auto", minWidth: 0 }}>{LINE_CELLS[c](r)}</div>
            </div>
          ) : LINE_CELLS[c](r)}
        </td>
      ))}
    </tr>
  );
}

/** Who the line is bought from: in Edit mode a dropdown until a PO holds the line, then the PO's supplier as text. */
function SupplierCell({ r }: { r: RowCtx }): ReactElement {
  if (r.editable && r.plansReady && picksSupplier(r.l)) return <SupplierPick r={r} />;
  const name = supplierOf(r.l);
  return name ? <span title={name} style={{ display: "block", fontSize: 12.5, ...ellipsis }}>{name}</span> : <span style={metaStyle}>-</span>;
}

/** The SKU's bound suppliers, main first and starred, then every other supplier; picking one of those binds it. */
function SupplierPick({ r }: { r: RowCtx }): ReactElement {
  const choices = r.l.supplierChoices ?? [];
  const others = r.suppliers.filter((s) => !choices.some((c) => c.id === s.id));
  const busy = r.busyKey === `${r.l.id}:supplier`;
  const picked = [...choices, ...others].some((c) => c.id === r.l.supplierId) ? r.l.supplierId ?? "" : "";
  return (
    <select aria-label={`Supplier for ${r.l.description}`} value={picked} disabled={busy} onChange={(ev) => r.saveSupplier(ev.target.value)}
      title={picked ? undefined : "No supplier on this line yet"}
      style={{ ...editInput, width: "100%", height: 26, minHeight: 26, fontSize: 12, color: picked ? undefined : WS.amber }}>
      {!picked && <option value="">{busy ? "Saving..." : "Pick a supplier"}</option>}
      {choices.map((c) => <option key={c.id} value={c.id}>{c.main ? "\u2605 " : ""}{c.name}{c.main ? " (main)" : ""}</option>)}
      {others.length > 0 && <optgroup label="Other suppliers">{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}
    </select>
  );
}

/** Where the goods are received: in Edit mode a dropdown until a PO holds the line, then text. */
function WarehouseCell({ r }: { r: RowCtx }): ReactElement {
  const name = r.l.warehouseName ?? null;
  if (r.editable && r.plansReady && picksSupplier(r.l) && r.warehouses.length > 0) {
    const busy = r.busyKey === `${r.l.id}:warehouse`;
    const picked = r.warehouses.some((w) => w.id === r.l.warehouseId) ? r.l.warehouseId ?? "" : "";
    return (
      <select aria-label={`Receive ${r.l.description} at`} value={picked} disabled={busy} onChange={(ev) => r.saveWarehouse(ev.target.value)}
        style={{ ...editInput, width: "100%", height: 26, minHeight: 26, fontSize: 12, color: picked ? undefined : WS.amber }}>
        {!picked && <option value="">{busy ? "Saving..." : "Pick a warehouse"}</option>}
        {r.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    );
  }
  return name ? <span title={name} style={{ display: "block", fontSize: 12.5, ...ellipsis }}>{name}</span> : <span style={metaStyle}>-</span>;
}

/** The handle a band, subcategory or line is dragged by. */
function Grip({ label, drag, color }: { label: string; drag: BandDrag; color: string }): ReactElement {
  return (
    <span role="button" aria-label={`Drag ${label} up or down`} title="Drag to move up or down"
      onPointerDown={(ev) => { ev.preventDefault(); ev.stopPropagation(); drag.onStart(); }}
      style={{ display: "flex", alignItems: "center", alignSelf: "stretch", padding: "0 2px 0 6px", color, cursor: drag.active ? "grabbing" : "grab", touchAction: "none", userSelect: "none", flexShrink: 0 }}>
      <GripVertical size={14} aria-hidden="true" />
    </span>
  );
}

/** A subcategory's heading under its category band, one step in; its date cells set every line of the subcategory
    the way the band's set every line of the category (owner, 2 Dec 2026). */
function SubRow({ label, count, columns, band, dates, drag }: { label: string; count: number; columns: readonly PoColumn[]; band: readonly [string, string, string]; dates: BandDates; drag?: BandDrag }): ReactElement {
  const td: CSSProperties = { padding: "0 6px", borderBottom: `1px solid ${WS.rowLine}`, background: BETA.surface, verticalAlign: "middle", overflow: "hidden" };
  return (
    <tr onPointerEnter={drag?.onEnter} onPointerUp={drag?.active ? drag.onDrop : undefined}
      style={{ opacity: drag?.dragging ? 0.5 : 1, boxShadow: drag?.target ? `inset 0 3px 0 ${BETA.accent}` : undefined }}>
      {bandParts(columns).map((p, i) => p.kind === "orderOn" || p.kind === "deliverOn"
        ? <td key={i} style={td}><GroupDate g={dates} which={p.kind} /></td>
        : p.kind === "blank" ? <td key={i} colSpan={p.span} style={td} /> : (
      <td key={i} colSpan={p.span} style={{ ...td, padding: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4, minHeight: 28, paddingLeft: drag ? 14 : 30, borderLeft: `4px solid ${band[1]}` }}>
          {drag && <Grip label={label} drag={drag} color={band[2]} />}
          <span style={{ fontSize: 12.5, fontWeight: 600, color: band[2], ...ellipsis }}>{label}</span>
          <span style={{ fontSize: 11.5, color: WS.text2, flexShrink: 0 }}>{count} line{count === 1 ? "" : "s"}</span>
        </div>
      </td>
      ))}
    </tr>
  );
}

/** One line as a stacked card, when the tab is narrower than the table needs. */
function LineCard(r: RowCtx): ReactElement {
  const touched = changed(r) !== null;
  const field = (label: string, child: ReactElement): ReactElement => (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}><span style={metaStyle}>{label}</span>{child}</div>
  );
  return (
    <li style={{ padding: "10px 12px", borderBottom: `1px solid ${WS.rowLine}`, display: "flex", flexDirection: "column", gap: 8, opacity: r.l.goesTo === "client" ? 0.75 : 1, background: touched ? TONES.amber.soft : BETA.surface }}>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "start" }}>
        <DescCell {...r} />
        {r.finance && <AmountCell {...r} />}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 72px", gap: 8 }}>
        {field("Variants", <VariantCell {...r} />)}
        {field(`Qty (${r.l.uom})`, <QtyCell {...r} />)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        {field("Starting", <ProcessingCell r={r} />)}
        {field("Ending", <DeliveryCell r={r} />)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        {field("Supplier", <SupplierCell r={r} />)}
        {field("Receive at", <WarehouseCell r={r} />)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
        {field("PO", <PoCell r={r} />)}
        {field("GR", <DocCell docs={r.grDocs} state={grState(r.l)} tab="gr" open={r.openDoc} />)}
        {field("DO", <DocCell docs={r.doDocs} state={r.l.do} tab="do" open={r.openDoc} />)}
      </div>
    </li>
  );
}

function SaveResult({ posted, onClose }: { posted: PostedVo[]; onClose: () => void }): ReactElement {
  const ok = posted.every((x) => x.applied);
  return (
    <div role="status" style={{ border: `1px solid ${ok ? TONES.accent.line : TONES.red.line}`, background: ok ? TONES.accent.soft : TONES.red.soft, borderRadius: 10, padding: "10px 12px", fontSize: 14, display: "flex", gap: 8, alignItems: "flex-start" }}>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
        {posted.map((x) => (
          <div key={x.docNo}>
            {x.applied
              ? <span style={{ color: WS.green }}><b>Saved.</b> {x.docNo} changed{x.amendmentNo ? ` (${x.amendmentNo}); the VO is in the VO tab.` : "."}</span>
              : <span style={{ color: WS.red }}><b>{x.docNo} not changed.</b> {x.refusal}</span>}
            {(x.poFlags ?? 0) > 0 && (
              <div style={{ color: WS.amber }}>
                {x.amendmentNo ? `${x.amendmentNo} raised: the` : "The"} PO line{x.poFlags === 1 ? " is" : "s are"} flagged for purchasing.
              </div>
            )}
            {x.followUps.length > 0 && (
              <div style={{ color: WS.amber }}>
                PO change waiting for approval (the PO has not changed yet): {x.followUps.map((f) => `${f.poNumber} (${f.amendmentNo})`).join(", ")}.
              </div>
            )}
          </div>
        ))}
      </div>
      <button type="button" style={btnStyle("outline", "sm")} onClick={onClose}>OK</button>
    </div>
  );
}
