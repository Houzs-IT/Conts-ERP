import type { ReactElement } from 'react';
import { changePaint, readTinCount } from './paintLineDraft';
import type { PaintOption, PaintRowDraft, PaintTinPick } from './paintLineTypes';
import { PaintSelect } from './PaintSelect';
import { WHOLE_TINS_ONLY } from './paintText';
import styles from './PaintLineBlock.module.css';

export function PaintPickRow({ row, paints, rowId, onChange, onRemove, focusAfterRender }: {
  row: PaintRowDraft;
  paints: PaintOption[];
  rowId: string;
  onChange: (row: PaintRowDraft) => void;
  onRemove: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const tins = paints.find((paint) => paint.key === row.key)?.tins ?? [];
  const picks: PaintTinPick[] = row.picks.length ? row.picks : [{ code: null, qty: '' }];
  const hasBadQty = picks.some((pick) => readTinCount(pick.qty) === null);
  const errorId = `${rowId}-error`;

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
        <PaintSelect id={`${rowId}-paint`} value={row.key} paints={paints} onChange={(key) => onChange(changePaint(row, key))} />
        <div className={styles.picks}>
          {picks.map((pick, position) => {
            const sizeId = `${rowId}-size-${position}`;
            const qtyId = `${rowId}-qty-${position}`;
            const chosen = tins.find((tin) => tin.code === pick.code);
            return (
              <div key={position} className={styles.pickLine}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={sizeId}>Tin size</label>
                  <select id={sizeId} className={styles.control} value={pick.code ?? ''} onChange={(event) => chooseSize(position, event.target.value, pick.qty)}>
                    <option value="">Choose</option>
                    {tins.map((tin) => (
                      <option key={tin.code} value={tin.code} disabled={tin.code !== pick.code && picks.some((other) => other.code === tin.code)}>
                        {tin.litres}L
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
                      aria-invalid={readTinCount(pick.qty) === null}
                      aria-describedby={errorId}
                      onChange={(event) => replacePick(position, { ...pick, qty: event.target.value })}
                    />
                    <span className={styles.unit}>can</span>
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
      <p id={errorId} className={styles.error} role="status">{hasBadQty ? WHOLE_TINS_ONLY : ''}</p>
    </li>
  );
}
