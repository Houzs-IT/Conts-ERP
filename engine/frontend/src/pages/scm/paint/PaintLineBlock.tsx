import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { hasMeasure, lookUpPaint, mainNameOf, measureOf, newPaintRow, readTinCount, switchCalculated } from './paintLineDraft';
import { fetchPaintSuggestion, paintSuggestionKey } from './paintLineQueries';
import type { PaintCatalog, PaintLineDraft, PaintMeasure, PaintRowDraft, PaintSuggestion, TinCount, UnlistedTin } from './paintLineTypes';
import { PaintCalculatedRow } from './PaintCalculatedRow';
import { PaintPickRow } from './PaintPickRow';
import styles from './PaintLineBlock.module.css';

function savedTinText(row: PaintRowDraft, isCalculated: boolean, catalog: PaintCatalog): string {
  const paint = catalog.paints.find((option) => option.key === row.key);
  const chosen = isCalculated
    ? Object.entries(row.counts ?? {})
    : row.picks.map((pick): [string, string] => [pick.code ?? '', pick.qty]);
  const tinText = chosen
    .filter(([code, qty]) => code !== '' && (readTinCount(qty) ?? 0) > 0)
    .map(([code, qty]) => `${qty} × ${paint?.tins.find((tin) => tin.code === code)?.litres ?? code}L`)
    .join(' + ');
  return `${paint?.name ?? row.key}: ${tinText || 'no tins yet'}`;
}

function UnlistedNotice({ tins }: { tins: UnlistedTin[] }): ReactElement | null {
  if (tins.length === 0) return null;
  const kept = tins.map((tin) => `${tin.count} × ${tin.name}`).join(', ');
  return <p className={styles.help}>Kept on this line: {kept}. No longer in the paint list. Change it in the project's PO tab.</p>;
}

export function PaintLineBlock({ lineName, draft, catalog, closedBy, canEdit, unlistedTins, onChange, takeRowId }: {
  lineName: string;
  draft: PaintLineDraft;
  catalog: PaintCatalog;
  closedBy: string | null;
  canEdit: boolean;
  unlistedTins: UnlistedTin[];
  onChange: (draft: PaintLineDraft) => void;
  takeRowId: () => number;
}): ReactElement {
  const idBase = useId();
  const queryClient = useQueryClient();
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  const addId = `${idBase}-add`;
  const [isSwitching, setIsSwitching] = useState(false);
  const isMounted = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  useEffect(() => {
    if (focusTargetId === null) return;
    const target = document.getElementById(focusTargetId);
    target?.focus();
    setFocusTargetId(null);
  }, [focusTargetId]);

  const measuredOf = (row: PaintRowDraft): PaintMeasure | null => {
    const { settings } = lookUpPaint(catalog, row.key);
    const checked = measureOf(row, settings);
    return checked.ok && hasMeasure(checked.measure, settings) ? checked.measure : null;
  };

  const suggestedFor = (row: PaintRowDraft): TinCount[] | null => {
    const measure = measuredOf(row);
    if (!measure) return null;
    const cached = queryClient.getQueryData<PaintSuggestion>(paintSuggestionKey(row.key, measure, catalog));
    return cached?.mixes[0]?.tins ?? null;
  };

  const toggleCalculated = async (isCalculated: boolean): Promise<void> => {
    const fetches = isCalculated ? [] : draft.rows.flatMap((row) => {
      const measure = measuredOf(row);
      if (row.counts || !measure || suggestedFor(row)) return [];
      return [queryClient.fetchQuery({
        queryKey: paintSuggestionKey(row.key, measure, catalog),
        queryFn: ({ signal }) => fetchPaintSuggestion(row.key, measure, catalog, signal),
        retry: false,
      })];
    });
    if (fetches.length > 0) {
      setIsSwitching(true);
      await Promise.allSettled(fetches);
      if (!isMounted.current) return;
      setIsSwitching(false);
    }
    onChange(switchCalculated(draft, isCalculated, suggestedFor));
  };

  const addPaint = (): void => {
    const unused = catalog.paints.find((paint) => !draft.rows.some((row) => row.key === paint.key)) ?? catalog.paints[0];
    if (!unused) return;
    const rowNumber = takeRowId();
    onChange({ ...draft, rows: [...draft.rows, newPaintRow(rowNumber, unused.key, lookUpPaint(catalog, unused.key).settings)] });
    setFocusTargetId(`${idBase}-${rowNumber}-${draft.isCalculated ? 'need' : 'size-0'}`);
  };

  if (closedBy !== null || !canEdit) {
    return (
      <section className={styles.block} aria-label={`Raw materials for ${lineName}`}>
        <div className={styles.head}>Raw materials</div>
        {draft.rows.length > 0 ? (
          <ul className={styles.saved}>
            {draft.rows.map((row) => <li key={row.id}>{savedTinText(row, draft.isCalculated, catalog)}</li>)}
          </ul>
        ) : (
          <p className={styles.help}>No paint yet.</p>
        )}
        <UnlistedNotice tins={unlistedTins} />
        <p className={styles.help}>{closedBy !== null ? `${closedBy} is completed, so these are final.` : 'Only the project team can change these.'}</p>
      </section>
    );
  }

  return (
    <section className={styles.block} aria-label={`Raw materials for ${lineName}`}>
      <div className={styles.top}>
        <div className={styles.head}>Raw materials</div>
        {draft.rows.length > 0 && (
          <label className={styles.check}>
            <input type="checkbox" checked={draft.isCalculated} disabled={isSwitching} onChange={(event) => void toggleCalculated(event.target.checked)} />
            <span>Calculate from {mainNameOf(catalog.settings)} or litres (optional)</span>
          </label>
        )}
      </div>
      <fieldset className={styles.editor} disabled={isSwitching}>
        {draft.rows.length > 0 && (
          <ul className={styles.rows}>
            {draft.rows.map((row) => {
              const rowProps = {
                row,
                rowId: `${idBase}-${row.id}`,
                onChange: (changed: PaintRowDraft) => onChange({ ...draft, rows: draft.rows.map((other) => (other.id === row.id ? changed : other)) }),
                onRemove: () => {
                  onChange({ ...draft, rows: draft.rows.filter((other) => other.id !== row.id) });
                  setFocusTargetId(addId);
                },
                focusAfterRender: setFocusTargetId,
              };
              return draft.isCalculated
                ? <PaintCalculatedRow key={row.id} {...rowProps} catalog={catalog} />
                : <PaintPickRow key={row.id} {...rowProps} catalog={catalog} />;
            })}
          </ul>
        )}
        {catalog.paints.length > 0
          ? <button type="button" id={addId} className={styles.linkButton} onClick={addPaint}>+ Add paint</button>
          : <p className={styles.help}>No raw materials to pick yet. Choose the sub-categories in Products, Calculation.</p>}
      </fieldset>
      <UnlistedNotice tins={unlistedTins} />
    </section>
  );
}
