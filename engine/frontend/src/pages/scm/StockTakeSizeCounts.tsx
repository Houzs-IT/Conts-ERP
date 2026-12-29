import { useCallback, useState, type KeyboardEvent } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { fmtQty } from '@2990s/shared';
import { userErrorText } from '../../lib/error-sentences';
import { belowZeroNote } from '../../conts/stockMarks';
import { NumberInput } from '../../vendor/scm/components/NumberInput';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { useAddStockTakeLine, type StockTakeOtherSize } from '../../vendor/scm/lib/stock-queries';
import { parseCounted, varianceOf, type LineDraft, type SizeCell } from './stock-take-grouping';
import styles from './StockTakeSizeCounts.module.css';

export const focusNextCountBox = (event: KeyboardEvent<HTMLInputElement>): void => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const sheet = event.currentTarget.closest('[data-count-sheet]');
  if (!sheet) return;
  const boxes = [...sheet.querySelectorAll<HTMLInputElement>('[data-count-box] input')];
  boxes[boxes.indexOf(event.currentTarget) + 1]?.focus();
};

type SizeCountsProps = {
  takeId: string;
  cells: SizeCell[];
  isBlind: boolean;
  isEditable: boolean;
  isStacked?: boolean;
  isSaveNeededFirst?: boolean;
  isSaving?: boolean;
  inputClassName?: string;
  onCount: (lineId: string, countedQtyInput: string) => void;
  onAdded: () => void;
};

export function StockTakeSizeCounts({ cells, isStacked, ...shared }: SizeCountsProps) {
  return (
    <div className={isStacked ? `${styles.sizes} ${styles.stacked}` : styles.sizes}>
      {cells.map((cell) => {
        if (cell.kind === 'line') {
          return <SizeBox key={cell.draft.id} draft={cell.draft} label={cell.sizeLabel ?? 'Qty'} {...shared} />;
        }
        return shared.isEditable ? <FoundSize key={cell.size.item_code} size={cell.size} {...shared} /> : null;
      })}
    </div>
  );
}

type SizeBoxProps = Omit<SizeCountsProps, 'cells' | 'isStacked'> & { draft: LineDraft; label: string };

function SizeBox({ draft, label, isBlind, isEditable, isSaving, inputClassName, onCount }: SizeBoxProps) {
  const variance = isBlind ? null : varianceOf(draft);
  const counted = parseCounted(draft.countedQtyInput);
  const tone = !variance ? '' : variance > 0 ? styles.over : styles.under;
  return (
    <div className={`${styles.size} ${tone}`}>
      <span className={styles.name}>{label}</span>
      <span className={styles.system}>
        {isBlind || draft.systemQty == null ? 'Not shown' : `System ${fmtQty(draft.systemQty)}`}
        {!isBlind && belowZeroNote(draft.systemQty) && <><br />{belowZeroNote(draft.systemQty)}</>}
      </span>
      <span className={styles.variance}>{variance ? `${variance > 0 ? '+' : ''}${fmtQty(variance)}` : ''}</span>
      <span className={styles.box} data-count-box="">
        {isEditable ? (
          <NumberInput
            sign="unsigned"
            decimal={false}
            aria-label={`Counted qty for ${draft.itemCode}`}
            value={counted}
            onValueChange={(countedQty) => onCount(draft.id, countedQty == null ? '' : String(countedQty))}
            onKeyDown={focusNextCountBox}
            disabled={isSaving}
            placeholder="—"
            className={`${styles.input} ${inputClassName ?? ''}`}
          />
        ) : (
          <span className={styles.input}>{counted == null ? '—' : fmtQty(counted)}</span>
        )}
      </span>
    </div>
  );
}

type FoundSizeProps = Omit<SizeCountsProps, 'cells' | 'isStacked'> & { size: StockTakeOtherSize };

function FoundSize({ takeId, size, isSaveNeededFirst, inputClassName, onAdded }: FoundSizeProps) {
  const notify = useNotify();
  const add = useAddStockTakeLine();
  const [isAsking, setIsAsking] = useState(false);
  const [countedQty, setCountedQty] = useState<number | null>(null);
  const label = size.size_label ?? size.item_code;
  const focusOnOpen = useCallback((form: HTMLDivElement | null) => form?.querySelector('input')?.focus(), []);

  const refuseUntilSaved = () => {
    if (isSaveNeededFirst) void notify({ title: 'Save your counts first', body: 'Adding a line reloads the sheet.', tone: 'error' });
    return isSaveNeededFirst === true;
  };

  const submit = () => {
    if (add.isPending || refuseUntilSaved()) return;
    if (countedQty == null) { void notify({ title: 'Type the counted quantity.', tone: 'error' }); return; }
    add.mutate(
      { id: takeId, itemCode: size.item_code, variantKey: '', countedQty },
      {
        onSuccess: onAdded,
        onError: (error) => {
          const isAlreadyOnSheet = 'body' in error && typeof error.body === 'string' && error.body.includes('line_exists');
          void notify({ title: isAlreadyOnSheet ? 'Already on the sheet' : 'Add line failed', body: userErrorText(error, 'Refresh the page and check the sheet.'), tone: 'error' });
          if (isAlreadyOnSheet) onAdded();
        },
      },
    );
  };

  if (!isAsking) {
    return (
      <button type="button" className={styles.found} aria-label={`Found ${size.product_name}, add to the sheet`} onClick={() => { if (!refuseUntilSaved()) setIsAsking(true); }}>
        <Plus size={12} strokeWidth={1.75} /> {label} found
      </button>
    );
  }
  return (
    <div ref={focusOnOpen} className={styles.asking}>
      <label>
        {label} counted
        <NumberInput
          sign="unsigned"
          decimal={false}
          aria-label={`Counted qty for ${size.item_code}`}
          value={countedQty}
          onValueChange={setCountedQty}
          onKeyDown={(event) => { if (event.key === 'Enter') submit(); }}
          className={`${styles.input} ${inputClassName ?? ''}`}
        />
      </label>
      <div className={styles.actions}>
        <Button variant="secondary" size="sm" onClick={submit} disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => { setIsAsking(false); setCountedQty(null); }}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
