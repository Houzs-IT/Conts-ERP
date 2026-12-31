import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import type { WorkChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { nameOfSelection, type SelectionEntry } from './calculationDraft';
import styles from './CalculationTab.module.css';
import { BUTTON_CLASS, CARD_CLASS } from './fields';

const describeSkuCount = (skuCount: number): string => (skuCount === 0 ? 'No SKU yet' : `${skuCount.toLocaleString('en-US')} ${skuCount === 1 ? 'SKU' : 'SKUs'}`);

export function SelectionList({ entries, works, openKey, canEdit, isBusy, onOpen, onAdd }: {
  entries: readonly SelectionEntry[];
  works: readonly WorkChoice[];
  openKey: string;
  canEdit: boolean;
  isBusy: boolean;
  onOpen: (selectionKey: string) => void;
  onAdd: () => void;
}): ReactElement {
  return (
    <nav aria-label="Works" className={`${CARD_CLASS} ${styles.works} !p-2`}>
      {entries.map((entry) => (
        <button
          key={entry.selectionKey} type="button" disabled={isBusy} aria-current={entry.selectionKey === openKey}
          className="min-h-12 min-w-0 break-words rounded-md border border-transparent px-2.5 py-1.5 text-left hover:bg-surface-2 aria-[current=true]:border-border aria-[current=true]:bg-surface-2"
          onClick={() => onOpen(entry.selectionKey)}
        >
          <strong className="block text-[13px] font-semibold text-ink">{nameOfSelection(entry, works)}</strong>
          <span className="block text-[12px] text-ink-secondary">{describeSkuCount(entry.draft.formulas.flatMap(({ materialIds }) => materialIds).length)}</span>
        </button>
      ))}
      {canEdit && <Button type="button" variant="ghost" className={`!justify-start !px-2.5 ${BUTTON_CLASS}`} disabled={isBusy} onClick={onAdd}><Plus size={14} strokeWidth={1.75} /> Add work</Button>}
    </nav>
  );
}
