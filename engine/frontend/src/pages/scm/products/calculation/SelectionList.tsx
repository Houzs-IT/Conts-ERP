import type { ReactElement } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import type { SelectionEntry } from './calculationDraft';
import { BUTTON_CLASS, CARD_CLASS } from './fields';

export function SelectionList({ entries, openKey, canEdit, isBusy, onOpen, onAdd }: {
  entries: readonly SelectionEntry[];
  openKey: string;
  canEdit: boolean;
  isBusy: boolean;
  onOpen: (selectionKey: string) => void;
  onAdd: () => void;
}): ReactElement {
  const catalog = useRenovationCatalog();
  return (
    <nav aria-label="Selections" className={`${CARD_CLASS} flex flex-col gap-1 !p-2`}>
      {entries.map(({ selectionKey, draft }) => {
        const materialCodes = [...new Set(draft.formulas.flatMap(({ subCategories }) => subCategories))];
        return (
          <button
            key={selectionKey} type="button" disabled={isBusy} aria-current={selectionKey === openKey}
            className="min-h-12 w-full min-w-0 break-words rounded-md border border-transparent px-2.5 py-1.5 text-left hover:bg-surface-2 aria-[current=true]:border-border aria-[current=true]:bg-surface-2"
            onClick={() => onOpen(selectionKey)}
          >
            <strong className="block text-[13px] font-semibold text-ink">{draft.name.trim() || 'No name yet'}</strong>
            <span className="block text-[12px] text-ink-secondary">{materialCodes.map((code) => catalog.label(code)).join(', ') || 'No raw materials yet'}</span>
          </button>
        );
      })}
      {canEdit && <Button type="button" variant="ghost" className={`!justify-start !px-2.5 ${BUTTON_CLASS}`} disabled={isBusy} onClick={onAdd}><Plus size={14} strokeWidth={1.75} /> Add selection</Button>}
    </nav>
  );
}
