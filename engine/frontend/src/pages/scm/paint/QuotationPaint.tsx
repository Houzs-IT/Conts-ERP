import { useState, type ReactElement } from 'react';
import { solveFormula } from '../../../vendor/shared/material-formula';
import { PaintLineBlock } from './PaintLineBlock';
import styles from './PaintLineBlock.module.css';
import { catalogForItem, draftFromSaved, hasMeasure, lineProblem, lookUpPaint, toSaveRequest } from './paintLineDraft';
import { usePaintCatalogs } from './paintLineQueries';
import type { LinePaint, PaintCatalog, PaintCatalogs, PaintLineDraft, PaintSaveRequest } from './paintLineTypes';
import { litreText } from './paintText';

let lastRowId = 0;
const takeRowId = (): number => (lastRowId += 1);

const draftOf = (paint: LinePaint | null): PaintLineDraft =>
  (paint ? draftFromSaved(paint, takeRowId) : { isCalculated: false, rows: [] });

const LOAD_FAILED = 'Raw materials could not be loaded. Refresh the page to try again.';

export function QuotationPaintBlock({ itemCode, lineName, paint: savedPaint, onChange }: {
  itemCode: string;
  lineName: string;
  paint: LinePaint | null | undefined;
  onChange: (paint: LinePaint | null) => void;
}): ReactElement | null {
  const paint = savedPaint ?? null;
  const catalogsQuery = usePaintCatalogs(true);
  const [held, setHeld] = useState(() => ({ paint, draft: draftOf(paint) }));
  if (held.paint !== paint) setHeld({ paint, draft: draftOf(paint) });

  const catalogs = catalogsQuery.data;
  if (!catalogs) {
    return paint ? <p role="status" className="text-[12px] text-ink-secondary">{catalogsQuery.isError ? LOAD_FAILED : 'Loading raw materials…'}</p> : null;
  }
  if (!catalogs.paintingCodes.includes(itemCode.trim())) return null;
  const catalog = catalogForItem(catalogs, itemCode);
  return (
    <PaintLineBlock
      lineName={lineName}
      draft={held.draft}
      catalog={catalog}
      closedBy={null}
      canEdit
      unlistedTins={[]}
      onChange={(draft) => {
        const changed = draft.rows.length > 0 ? toSaveRequest(draft, catalog) : null;
        setHeld({ paint: changed, draft });
        onChange(changed);
      }}
      takeRowId={takeRowId}
    />
  );
}

function neededLitres(paint: PaintSaveRequest['paints'][number], catalog: PaintCatalog): number | null {
  if (paint.unit === 'L') return paint.litres;
  const { settings } = lookUpPaint(catalog, paint.key);
  if (!hasMeasure(paint, settings)) return null;
  const solved = solveFormula(settings, paint.numbers, paint.sparePercent);
  return solved.ok ? solved.amount : null;
}

function SavedPaintText({ paint, isCalculated, catalog }: { paint: PaintSaveRequest['paints'][number]; isCalculated: boolean; catalog: PaintCatalog }): ReactElement {
  const option = lookUpPaint(catalog, paint.key).paint;
  const tins = (paint.tins ?? [])
    .map(({ code, count }) => ({ code, count, litres: option?.tins.find((tin) => tin.code === code)?.litres }))
    .sort((left, right) => (right.litres ?? 0) - (left.litres ?? 0))
    .map(({ code, count, litres }) => `${count}\u00a0×\u00a0${litres === undefined ? code : `${litres}L`}`);
  const litres = isCalculated ? neededLitres(paint, catalog) : null;
  return <li><b>{option?.name ?? 'Paint no longer in the list'}</b>: {tins.join(' + ')}{litres === null ? '' : `, for ${litreText(litres)} L`}</li>;
}

export function SavedQuotationPaint({ itemCode, paint }: { itemCode: string; paint: LinePaint | null | undefined }): ReactElement | null {
  const catalogsQuery = usePaintCatalogs(Boolean(paint));
  if (!paint) return null;
  const catalog = catalogsQuery.data && catalogForItem(catalogsQuery.data, itemCode);
  return (
    <div className={styles.block}>
      <div className={styles.savedTop}><span className={styles.head}>Raw materials</span><span className={styles.help}>Staff only</span></div>
      {catalog ? (
        <ul className={styles.saved}>
          {paint.paints.map((entry, index) => <SavedPaintText key={index} paint={entry} isCalculated={paint.isCalculated} catalog={catalog} />)}
        </ul>
      ) : <p role="status" className={styles.help}>{catalogsQuery.isError ? LOAD_FAILED : 'Loading raw materials…'}</p>}
    </div>
  );
}

interface PaintedLine { itemCode: string | null; description: string; paint?: LinePaint | null }

export function findQuotationPaintProblem(lines: readonly PaintedLine[], catalogs: PaintCatalogs | undefined): string {
  if (!catalogs) return '';
  for (const { itemCode, description, paint } of lines) {
    const code = (itemCode ?? '').trim();
    const isUnchanged = paint?.kind === 'paint';
    if (!paint || isUnchanged || !catalogs.paintingCodes.includes(code)) continue;
    const problem = lineProblem(draftOf(paint), catalogForItem(catalogs, code), description.trim() || code);
    if (problem) return problem;
  }
  return '';
}
