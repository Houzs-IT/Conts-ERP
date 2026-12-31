import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import { userErrorText } from '../../../../lib/error-sentences';
import { useUnsavedWork } from '../../../../lib/unsavedWork';
import { useConfirm } from '../../../../vendor/scm/components/ConfirmDialog';
import { useCalculationChoices, useMaterialCalculations, type CalculationChoices, type MaterialCalculationList } from '../../../../vendor/scm/lib/material-calculation-queries';
import { DISCARD_CHANGES_QUESTION, hasChanges, isStarted, openCopy, openListed, openNewSelection } from './calculationDraft';
import styles from './CalculationTab.module.css';
import { EditorCard } from './EditorCard';
import { BUTTON_CLASS, CARD_CLASS, ErrorText, HELP_CLASS } from './fields';
import { SelectionList } from './SelectionList';
import { useSelectionDraft } from './useSelectionDraft';

type UnsavedListener = (hasUnsaved: boolean) => void;

export function CalculationTab({ onUnsavedChange, onManageWorks }: { onUnsavedChange: UnsavedListener; onManageWorks: () => void }): ReactElement {
  const calculations = useMaterialCalculations();
  const choices = useCalculationChoices();
  if (calculations.data && choices.data) {
    return <Workspace loaded={calculations.data} choices={choices.data} onUnsavedChange={onUnsavedChange} onManageWorks={onManageWorks} />;
  }
  const failure = calculations.error ?? choices.error;
  const retry = (): void => {
    for (const query of [calculations, choices]) if (query.error) void query.refetch();
  };
  return (
    <div className={`${CARD_CLASS} flex flex-col items-start gap-3`}>
      {failure ? (
        <>
          <ErrorText>{userErrorText(failure, 'Could not load the calculations. Try again.')}</ErrorText>
          <Button type="button" variant="secondary" className={BUTTON_CLASS} onClick={retry}>Try again</Button>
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
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsaved]);
  return async (leave) => {
    if (!hasUnsaved || await askConfirm(DISCARD_CHANGES_QUESTION)) leave();
  };
}

function Workspace({ loaded, choices, onUnsavedChange, onManageWorks }: {
  loaded: MaterialCalculationList;
  choices: CalculationChoices;
  onUnsavedChange: UnsavedListener;
  onManageWorks: () => void;
}): ReactElement {
  const { calculations, canEdit } = loaded;
  const state = useSelectionDraft(calculations);
  const { opened, entries, show } = state;
  const guardLeave = useDiscardGuard(canEdit && hasChanges(opened), onUnsavedChange);
  const focusAfterRender = useFocusAfterRender();

  const openKey = (selectionKey: string): void => {
    if (selectionKey !== opened.selectionKey) void guardLeave(() => show(openListed(calculations, selectionKey)));
  };
  const addWork = (): void => {
    void guardLeave(() => {
      show(openNewSelection());
      focusAfterRender('calculation-work');
    });
  };
  const copyWork = (): void => {
    void guardLeave(() => {
      show(openCopy(opened.startedAs));
      focusAfterRender('calculation-work');
    });
  };

  return (
    <div className={styles.tab}>
      <div className={styles.grid}>
        <SelectionList entries={entries} choices={choices} openKey={opened.selectionKey} canEdit={canEdit} isBusy={state.isSaving} onOpen={openKey} onAdd={addWork} onCopy={isStarted(opened.startedAs) ? copyWork : null} />
        <EditorCard
          state={state} choices={choices} canEdit={canEdit} focusAfterRender={focusAfterRender} onManageWorks={onManageWorks}
          onCancel={() => show(openListed(calculations, opened.selectionKey))}
        />
      </div>
    </div>
  );
}
