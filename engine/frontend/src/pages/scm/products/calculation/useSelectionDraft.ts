import { useState } from 'react';
import { userErrorText } from '../../../../lib/error-sentences';
import type { SavedMaterialCalculation } from '../../../../vendor/shared/material-formula';
import { useSaveMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import {
  findProblems, listSelections, openListed, openSelection, pickShownProblems, toCalculation,
  type OpenedSelection, type Problems, type SelectionDraft, type SelectionEntry,
} from './calculationDraft';

export interface SelectionDraftState {
  opened: OpenedSelection;
  entries: SelectionEntry[];
  shownProblems: Problems;
  failedSaveCount: number;
  failureText: string;
  savedText: string;
  isSaving: boolean;
  isOutdated: boolean;
  show: (selection: OpenedSelection) => void;
  changeDraft: (draft: SelectionDraft) => void;
  saveChanges: () => Promise<void>;
}

export function useSelectionDraft(calculations: readonly SavedMaterialCalculation[]): SelectionDraftState {
  const [opened, setOpened] = useState<OpenedSelection>(() => openListed(calculations));
  const [failedSaveCount, setFailedSaveCount] = useState(0);
  const [saveError, setSaveError] = useState('');
  const [savedText, setSavedText] = useState('');
  const save = useSaveMaterialCalculation();
  const entries = listSelections(calculations, opened);
  const others = entries.filter(({ selectionKey }) => selectionKey !== opened.selectionKey).map(({ draft }) => draft);
  const problems = findProblems(opened.draft, others);
  const hasProblems = Object.keys(problems).length > 0;
  const latestSaved = calculations.find(({ id }) => id === opened.saved?.id);

  const clearMessages = (): void => {
    setSaveError('');
    setSavedText('');
  };
  const show = (selection: OpenedSelection): void => {
    setOpened(selection);
    setFailedSaveCount(0);
    clearMessages();
  };
  const saveChanges = async (): Promise<void> => {
    clearMessages();
    if (hasProblems) return setFailedSaveCount(failedSaveCount + 1);
    try {
      const { calculation } = await save.mutateAsync({ ...toCalculation(opened.draft), ...opened.saved });
      show(openSelection(calculation));
      setSavedText('Saved.');
    } catch (failure) {
      setSaveError(userErrorText(failure, 'The calculation could not be saved. Try again.'));
    }
  };

  return {
    opened, entries, failedSaveCount, savedText, show, saveChanges, isSaving: save.isPending,
    shownProblems: pickShownProblems(problems, failedSaveCount > 0),
    failureText: saveError || (failedSaveCount > 0 && hasProblems ? 'Not saved. Fix what is marked in red.' : ''),
    isOutdated: Boolean(opened.saved && latestSaved && latestSaved.version > opened.saved.version),
    changeDraft: (draft) => {
      setOpened({ ...opened, draft });
      clearMessages();
    },
  };
}
