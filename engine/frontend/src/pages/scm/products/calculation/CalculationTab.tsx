import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import { userErrorText } from '../../../../lib/error-sentences';
import { useUnsavedWork } from '../../../../lib/unsavedWork';
import type { SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import { useConfirm } from '../../../../vendor/scm/components/ConfirmDialog';
import { useMaterialCalculations } from '../../../../vendor/scm/lib/material-calculation-queries';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { DISCARD_CHANGES_QUESTION, hasChanges, openListed, openNewSelection, type OpenedSelection, type SelectionEntry } from './calculationDraft';
import styles from './CalculationTab.module.css';
import { EditorCard } from './EditorCard';
import { CARD_CLASS, ErrorText, HELP_CLASS } from './fields';
import { SelectionList } from './SelectionList';
import { TryPanel } from './TryPanel';
import { useSelectionDraft } from './useSelectionDraft';

type UnsavedListener = (hasUnsaved: boolean) => void;

export function CalculationTab({ onUnsavedChange }: { onUnsavedChange: UnsavedListener }): ReactElement {
  const calculations = useMaterialCalculations();
  if (calculations.data) {
    return <Workspace calculations={calculations.data.calculations} canEdit={calculations.data.canEdit} onUnsavedChange={onUnsavedChange} />;
  }
  return (
    <div className={`${CARD_CLASS} flex flex-col items-start gap-3`}>
      {calculations.error ? (
        <>
          <ErrorText>{userErrorText(calculations.error, 'Could not load the calculations. Try again.')}</ErrorText>
          <Button type="button" variant="secondary" onClick={() => void calculations.refetch()}>Try again</Button>
        </>
      ) : <p role="status" className={HELP_CLASS}>Loading calculations...</p>}
    </div>
  );
}

function useFocusAfterRender(): (elementId: string) => void {
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  useEffect(() => {
    if (focusTargetId === null) return;
    document.getElementById(focusTargetId)?.focus();
    setFocusTargetId(null);
  }, [focusTargetId]);
  return setFocusTargetId;
}

function useDiscardGuard(hasUnsaved: boolean, onUnsavedChange: UnsavedListener): (leave: () => void) => Promise<void> {
  const askConfirm = useConfirm();
  useUnsavedWork(hasUnsaved);
  useEffect(() => {
    onUnsavedChange(hasUnsaved);
    return () => onUnsavedChange(false);
  }, [hasUnsaved, onUnsavedChange]);
  return async (leave) => {
    if (!hasUnsaved || await askConfirm(DISCARD_CHANGES_QUESTION)) leave();
  };
}

function useNewSelection(entries: readonly SelectionEntry[]): () => OpenedSelection {
  const catalog = useRenovationCatalog();
  return () => {
    const takenCodes = entries.flatMap(({ draft }) => draft.subCategories);
    const freeWork = catalog.all.find(({ group, code, active }) => group === 'WORKS' && active !== false && !takenCodes.includes(code));
    return openNewSelection(freeWork?.code);
  };
}

function Workspace({ calculations, canEdit, onUnsavedChange }: {
  calculations: readonly SavedMaterialCalculation[];
  canEdit: boolean;
  onUnsavedChange: UnsavedListener;
}): ReactElement {
  const state = useSelectionDraft(calculations);
  const { opened, entries, show } = state;
  const guardLeave = useDiscardGuard(canEdit && hasChanges(opened), onUnsavedChange);
  const buildSelection = useNewSelection(entries);
  const focusAfterRender = useFocusAfterRender();

  const openKey = (selectionKey: string): void => {
    if (selectionKey !== opened.selectionKey) void guardLeave(() => show(openListed(calculations, selectionKey)));
  };
  const addSelection = (): void => {
    void guardLeave(() => {
      show(buildSelection());
      focusAfterRender('calculation-selection-name');
    });
  };

  return (
    <div className={styles.tab}>
      <div className={styles.grid}>
        <SelectionList entries={entries} openKey={opened.selectionKey} canEdit={canEdit} isBusy={state.isSaving} onOpen={openKey} onAdd={addSelection} />
        <EditorCard state={state} canEdit={canEdit} focusAfterRender={focusAfterRender} onCancel={() => show(openListed(calculations, opened.selectionKey))} />
        <aside aria-label="Try it on an order line" className={`${styles.preview} min-w-0`}>
          <TryPanel key={opened.selectionKey} draft={opened.draft} />
        </aside>
      </div>
    </div>
  );
}
