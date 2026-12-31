import { useState } from 'react';
import { userErrorText } from '../../../../lib/error-sentences';
import type { MaterialCalculation, SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import { useDeleteMaterialCalculation, useSaveMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import {
  describeConflict, findProblems, listSelections, openListed, openSelection, pickShownProblems, toCalculation, toDraftCalculation,
  type OpenedSelection, type Problems, type SelectionDraft, type SelectionEntry,
} from './calculationDraft';

export interface SelectionDraftState {
  opened: OpenedSelection;
  entries: SelectionEntry[];
  shownProblems: Problems;
  panelKey: string;
  failedSaveCount: number;
  failureText: string;
  savedText: string;
  isSaving: boolean;
  show: (selection: OpenedSelection) => void;
  changeDraft: (draft: SelectionDraft) => void;
  saveChanges: () => Promise<void>;
  saveDraft: () => Promise<void>;
  deleteOpened: () => Promise<void>;
}

export function useSelectionDraft(calculations: readonly SavedMaterialCalculation[]): SelectionDraftState {
  const [opened, setOpened] = useState<OpenedSelection>(() => openListed(calculations));
  const [failedSaveCount, setFailedSaveCount] = useState(0);
  const [saveError, setSaveError] = useState('');
  const [savedText, setSavedText] = useState('');
  const [panelKey, setPanelKey] = useState(opened.selectionKey);
  const save = useSaveMaterialCalculation();
  const remove = useDeleteMaterialCalculation();
  const entries = listSelections(calculations, opened);
  const problems = findProblems(opened.draft);
  const hasProblems = Object.keys(problems).length > 0;

  const clearMessages = (): void => {
    setSaveError('');
    setSavedText('');
  };
  const replaceOpened = (selection: OpenedSelection): void => {
    setOpened(selection);
    setFailedSaveCount(0);
    clearMessages();
  };
  const show = (selection: OpenedSelection): void => {
    if (selection.selectionKey !== opened.selectionKey) setPanelKey(selection.selectionKey);
    replaceOpened(selection);
  };
  const store = async (calculation: MaterialCalculation, doneText: string): Promise<void> => {
    try {
      const saved = await save.mutateAsync({ ...calculation, ...opened.saved });
      replaceOpened(openSelection(saved.calculation));
      setSavedText(doneText);
    } catch (failure) {
      setSaveError(userErrorText(failure, 'The calculation could not be saved. Try again.'));
    }
  };
  const saveChanges = async (): Promise<void> => {
    clearMessages();
    if (hasProblems) return setFailedSaveCount(failedSaveCount + 1);
    await store(toCalculation(opened.draft), 'Saved.');
  };
  const saveDraft = async (): Promise<void> => {
    clearMessages();
    setFailedSaveCount(0);
    if (opened.draft.workSkuId === null) return setSaveError('Pick the work first.');
    await store(toDraftCalculation(opened.draft), 'Draft saved. Orders do not use it yet.');
  };
  const deleteOpened = async (): Promise<void> => {
    if (!opened.saved) return;
    const { id: deletedId } = opened.saved;
    clearMessages();
    try {
      await remove.mutateAsync(deletedId);
      show(openListed(calculations.filter(({ id }) => id !== deletedId)));
    } catch (failure) {
      setSaveError(userErrorText(failure, 'The formula could not be deleted. Try again.'));
    }
  };

  return {
    opened, entries, panelKey, failedSaveCount, savedText, show, saveChanges, saveDraft, deleteOpened, isSaving: save.isPending || remove.isPending,
    shownProblems: pickShownProblems(problems, failedSaveCount > 0),
    failureText: describeConflict(opened.saved, calculations) || saveError || (failedSaveCount > 0 && hasProblems ? 'Not saved. Fix the red fields.' : ''),
    changeDraft: (draft) => {
      setOpened({ ...opened, draft });
      clearMessages();
    },
  };
}
