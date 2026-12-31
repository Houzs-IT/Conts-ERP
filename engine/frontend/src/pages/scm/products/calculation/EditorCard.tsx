import { useEffect, useRef, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import type { CalculationChoices } from '../../../../vendor/scm/lib/material-calculation-queries';
import { BUTTON_CLASS, CARD_CLASS, ErrorText, HELP_CLASS } from './fields';
import { SelectionEditor } from './SelectionEditor';
import type { SelectionDraftState } from './useSelectionDraft';

export function EditorCard({ state, choices, canEdit, onCancel, onManageWorks, focusAfterRender }: {
  state: SelectionDraftState;
  choices: CalculationChoices;
  canEdit: boolean;
  onCancel: () => void;
  onManageWorks: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state.failedSaveCount > 0) editorRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus();
  }, [state.failedSaveCount]);

  return (
    <section ref={editorRef} aria-label="Calculation settings" className={`${CARD_CLASS} flex flex-col gap-5`}>
      {!canEdit && <p className={HELP_CLASS}>View only. Editing needs product edit permission.</p>}
      <fieldset key={state.panelKey} className="min-w-0" disabled={!canEdit || state.isSaving}>
        <SelectionEditor
          draft={state.opened.draft} choices={choices} takenWorkIds={state.takenWorkIds} problems={canEdit ? state.shownProblems : {}} canEdit={canEdit}
          onChange={state.changeDraft} onManageWorks={onManageWorks} focusAfterRender={focusAfterRender}
        />
      </fieldset>
      {canEdit && <SaveBar state={state} onCancel={onCancel} />}
    </section>
  );
}

function SaveBar({ state, onCancel }: { state: SelectionDraftState; onCancel: () => void }): ReactElement {
  const { savedText, failureText, isSaving, saveChanges } = state;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
      <p role="status" className={`${HELP_CLASS} empty:hidden`}>{savedText}</p>
      {failureText && <div className="basis-full text-right"><ErrorText>{failureText}</ErrorText></div>}
      <Button type="button" variant="secondary" className={BUTTON_CLASS} disabled={isSaving} onClick={onCancel}>Cancel</Button>
      <Button type="button" className={BUTTON_CLASS} disabled={isSaving} onClick={() => void saveChanges()}>{isSaving ? 'Saving...' : 'Save changes'}</Button>
    </div>
  );
}
