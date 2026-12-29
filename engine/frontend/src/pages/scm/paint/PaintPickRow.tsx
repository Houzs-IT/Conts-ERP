import type { ReactElement } from 'react';
import { fmtMoneySen } from '@2990s/shared';
import { changePaint, readTinCount } from './paintLineDraft';
import type { PaintCatalog, PaintRowDraft, PaintTin, PaintTinPick } from './paintLineTypes';
import { PaintSelect } from './PaintSelect';
import { litreText, WHOLE_TINS_ONLY } from './paintText';
import styles from './PaintLineBlock.module.css';

const sizeText = (tin: PaintTin, canSeeCosts: boolean): string => {
  if (!canSeeCosts) return `${tin.litres}L`;
  return `${tin.litres}L, ${tin.priceSen === null ? 'no price' : fmtMoneySen(tin.priceSen)}`;
};

export function PaintPickRow({ row, catalog, rowId, onChange, onRemove, focusAfterRender }: {
  row: PaintRowDraft;
  catalog: PaintCatalog;
  rowId: string;
  onChange: (row: PaintRowDraft) => void;
  onRemove: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const { paints, canSeeCosts } = catalog;
  const paint = paints.find((option) => option.key === row.key);
  const paintName = paint?.name ?? row.key;
  const tins = paint?.tins ?? [];
  const picks: PaintTinPick[] = row.picks.length ? row.picks : [{ code: null, qty: '' }];
  const hasBadQty = picks.some((pick) => readTinCount(pick.qty) === null);
  const errorId = `${rowId}-error`;
  const chosenTins = picks.flatMap((pick) => {
    const tin = tins.find(({ code }) => code === pick.code);
    const count = readTinCount(pick.qty) ?? 0;
    return tin && count > 0 ? [{ tin, count }] : [];
  });
  const totalLitres = chosenTins.reduce((sum, { tin, count }) => sum + tin.litres * count, 0);
  const totalSen = chosenTins.reduce((sum, { tin, count }) => sum + (tin.priceSen ?? 0) * count, 0);
  const hasUnpricedTin = chosenTins.some(({ tin }) => tin.priceSen === null);

  const replacePick = (position: number, changed: PaintTinPick): void =>
    onChange({ ...row, picks: picks.map((pick, index) => (index === position ? changed : pick)) });

  const chooseSize = (position: number, code: string, qty: string): void => {
    replacePick(position, { code: code || null, qty: code ? qty : '' });
    focusAfterRender(`${rowId}-${code ? 'qty' : 'size'}-${position}`);
  };

  const removePick = (position: number): void => {
    if (picks.length === 1) {
      onRemove();
      return;
    }
    onChange({ ...row, picks: picks.filter((_, index) => index !== position) });
    focusAfterRender(`${rowId}-more`);
  };

  return (
    <li className={styles.paint}>
      <div className={styles.pickAsk}>
        <PaintSelect id={`${rowId}-paint`} value={row.key} paints={paints} onChange={(key) => onChange(changePaint(row, key, catalog))} />
        <div className={styles.picks}>
          {picks.map((pick, position) => {
            const sizeId = `${rowId}-size-${position}`;
            const qtyId = `${rowId}-qty-${position}`;
            const chosen = tins.find((tin) => tin.code === pick.code);
            return (
              <div key={position} className={styles.pickLine}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={sizeId}>Tin size</label>
                  <select id={sizeId} className={styles.control} aria-label={`${paintName}: tin size`} value={pick.code ?? ''} onChange={(event) => chooseSize(position, event.target.value, pick.qty)}>
                    <option value="">Choose</option>
                    {tins.map((tin) => (
                      <option key={tin.code} value={tin.code} disabled={tin.code !== pick.code && picks.some((other) => other.code === tin.code)}>
                        {sizeText(tin, canSeeCosts)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={qtyId}>Qty</label>
                  <span className={styles.unitBox}>
                    <input
                      id={qtyId}
                      type="text"
                      className={styles.control}
                      inputMode="numeric"
                      autoComplete="off"
                      value={pick.qty}
                      disabled={pick.code === null}
                      aria-label={`${paintName}: qty`}
                      aria-invalid={readTinCount(pick.qty) === null}
                      aria-describedby={`${qtyId}-unit ${errorId}`}
                      onChange={(event) => replacePick(position, { ...pick, qty: event.target.value })}
                    />
                    <span id={`${qtyId}-unit`} className={styles.unit}>can</span>
                  </span>
                </div>
                <button type="button" className={styles.icon} aria-label={`Remove ${chosen ? `${chosen.litres}L` : 'size'}`} onClick={() => removePick(position)}>
                  ×
                </button>
              </div>
            );
          })}
          {picks.length < tins.length && (
            <button
              type="button"
              id={`${rowId}-more`}
              className={styles.linkButton}
              onClick={() => {
                onChange({ ...row, picks: [...picks, { code: null, qty: '' }] });
                focusAfterRender(`${rowId}-size-${picks.length}`);
              }}
            >
              + Add size
            </button>
          )}
        </div>
      </div>
      {chosenTins.length > 0 && (
        <p className={styles.help}>
          Total: {litreText(totalLitres)} L{canSeeCosts && (hasUnpricedTin ? '. Add a supplier price on the SKU to see the cost.' : `, paint cost ${fmtMoneySen(totalSen)}`)}
        </p>
      )}
      <p id={errorId} className={styles.error} role="status">{hasBadQty ? WHOLE_TINS_ONLY : ''}</p>
    </li>
  );
}
