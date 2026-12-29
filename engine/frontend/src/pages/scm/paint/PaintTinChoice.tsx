import type { ReactElement } from 'react';
import { fmtMoneySen } from '@2990s/shared';
import { readTinCount } from './paintLineDraft';
import type { PaintMix, PaintOption, PaintSuggestion, PaintTin } from './paintLineTypes';
import { litreText, WHOLE_TINS_ONLY } from './paintText';
import styles from './PaintLineBlock.module.css';

const LITRE_TOLERANCE = 0.001;

const countInMix = (mix: PaintMix, code: string): number => mix.tins.find((tin) => tin.code === code)?.count ?? 0;

const mixText = (mix: PaintMix, tins: PaintTin[]): string =>
  [...tins]
    .sort((smaller, larger) => larger.litres - smaller.litres)
    .filter((tin) => countInMix(mix, tin.code) > 0)
    .map((tin) => `${countInMix(mix, tin.code)} × ${tin.litres}L`)
    .join(' + ');

function mixReason(mix: PaintMix, position: number, canSeeCosts: boolean): string {
  const extra = mix.extraLitres > LITRE_TOLERANCE ? `${litreText(mix.extraLitres)} L extra` : 'exact';
  if (!canSeeCosts) return extra;
  if (position === 0) return `Cheapest, ${extra}`;
  if (mix.moreSen === null || mix.moreSen === 0) return `Same price, ${extra}`;
  return `${fmtMoneySen(mix.moreSen)} more, ${extra}`;
}

export function PaintTinChoice({ paint, mainName, canSeeCosts, counts, suggestion, isWorking, rowId, onCounts }: {
  paint: PaintOption;
  mainName: string;
  canSeeCosts: boolean;
  counts: Record<string, string> | null;
  suggestion: PaintSuggestion | undefined;
  isWorking: boolean;
  rowId: string;
  onCounts: (counts: Record<string, string>) => void;
}): ReactElement {
  const { tins } = paint;
  const mixes = suggestion?.mixes ?? [];
  const cheapest = mixes[0];
  const fromMix = (mix: PaintMix): Record<string, string> =>
    Object.fromEntries(tins.map((tin) => [tin.code, String(countInMix(mix, tin.code))]));
  const source = counts ?? (cheapest ? fromMix(cheapest) : null);
  const shown: Record<string, string> = Object.fromEntries(tins.map((tin) => [tin.code, source ? source[tin.code] ?? '0' : isWorking ? '' : '0']));
  const numberOf = (tin: PaintTin): number => readTinCount(shown[tin.code] ?? '') ?? 0;
  const areCountsReadable = tins.every((tin) => readTinCount(shown[tin.code] ?? '') !== null);
  const totalLitres = tins.reduce((sum, tin) => sum + numberOf(tin) * tin.litres, 0);
  const totalSen = tins.reduce((sum, tin) => sum + numberOf(tin) * (tin.priceSen ?? 0), 0);
  const hasUnpricedChosen = tins.some((tin) => numberOf(tin) > 0 && !tin.isPriced);
  const unpriced = tins.filter((tin) => !tin.isPriced).map((tin) => `${tin.litres}L`);

  let verdict = '';
  let isWarning = true;
  if (!areCountsReadable) verdict = WHOLE_TINS_ONLY;
  else if (suggestion && source && suggestion.litres - totalLitres > LITRE_TOLERANCE) verdict = `${litreText(suggestion.litres - totalLitres)} L short of ${litreText(suggestion.litres)} L.`;
  else if (canSeeCosts && hasUnpricedChosen) verdict = 'One size here has no price, so the total is too low.';
  else if (canSeeCosts && cheapest && cheapest.costSen !== null && totalSen > cheapest.costSen) verdict = `${fmtMoneySen(totalSen - cheapest.costSen)} more than the cheapest.`;
  else if (!canSeeCosts && suggestion && source && totalLitres - suggestion.litres > LITRE_TOLERANCE) {
    verdict = `${litreText(totalLitres - suggestion.litres)} L extra.`;
    isWarning = false;
  }

  return (
    <div className={styles.answer}>
      {unpriced.length > 0 && (
        <p className={styles.notice}>
          {unpriced.join(' and ')} {unpriced.length > 1 ? 'have' : 'has'} no supplier price, so {unpriced.length > 1 ? 'they are' : 'it is'} left out of the suggestion.
        </p>
      )}
      <div className={styles.two}>
        <div>
          <div className={styles.label}>Suggested tins</div>
          {mixes.length > 0 ? (
            <div className={styles.options} role="group" aria-label={`${paint.name}: tins to buy`}>
              {mixes.map((mix, position) => (
                <button
                  key={position}
                  type="button"
                  className={styles.option}
                  aria-pressed={areCountsReadable && tins.every((tin) => numberOf(tin) === countInMix(mix, tin.code))}
                  onClick={() => onCounts(fromMix(mix))}
                >
                  <span className={styles.mix}>{mixText(mix, tins)}</span>
                  <span className={styles.mix}>{canSeeCosts && mix.costSen !== null ? fmtMoneySen(mix.costSen) : ''}</span>
                  <span className={styles.why}>{mixReason(mix, position, canSeeCosts)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className={styles.help} role="status">
              {isWorking
                ? 'Working out the tins...'
                : suggestion
                  ? 'Add supplier prices to get a suggestion, or type the tins.'
                  : `Type the ${mainName} or litres to get the cheapest tins, or type the tins yourself.`}
            </p>
          )}
        </div>
        <div>
          <table className={styles.tins}>
            <thead>
              <tr>
                <th scope="col">Tin</th>
                {canSeeCosts && <th scope="col">Price</th>}
                <th scope="col">Order</th>
                {canSeeCosts && <th scope="col">Amount</th>}
              </tr>
            </thead>
            <tbody>
              {tins.map((tin) => (
                <tr key={tin.code}>
                  <th scope="row">{tin.litres}L</th>
                  {canSeeCosts && <td>{tin.priceSen !== null ? fmtMoneySen(tin.priceSen) : <span className={styles.none}>No price</span>}</td>}
                  <td>
                    <input
                      id={`${rowId}-count-${tin.code}`}
                      type="text"
                      className={`${styles.control} ${styles.count}`}
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={`${paint.name}: ${tin.litres}L tins to order`}
                      aria-invalid={readTinCount(shown[tin.code] ?? '') === null}
                      value={shown[tin.code] ?? ''}
                      onChange={(event) => onCounts({ ...shown, [tin.code]: event.target.value })}
                    />
                  </td>
                  {canSeeCosts && <td>{!isWorking && numberOf(tin) > 0 && tin.priceSen !== null ? fmtMoneySen(numberOf(tin) * tin.priceSen) : '-'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <div className={styles.total}>
            <span>{isWorking ? '-' : areCountsReadable ? `${litreText(totalLitres)} L in total` : ''}</span>
            {canSeeCosts && <strong>{areCountsReadable && !isWorking ? fmtMoneySen(totalSen) : '-'}</strong>}
          </div>
          <p className={`${isWarning ? styles.warning : styles.help} ${styles.verdict}`} role="status">{verdict}</p>
        </div>
      </div>
    </div>
  );
}
