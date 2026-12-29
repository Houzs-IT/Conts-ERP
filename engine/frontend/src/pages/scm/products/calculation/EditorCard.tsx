import { useEffect, useRef, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import { CARD_CLASS, ErrorText, HELP_CLASS } from './fields';
import { SelectionEditor } from './SelectionEditor';
import type { SelectionDraftState } from './useSelectionDraft';

export function EditorCard({ state, canEdit, onCancel, focusAfterRender }: {
  state: SelectionDraftState;
  canEdit: boolean;
  onCancel: () => void;
  focusAfterRender: (elementId: string) => void;
}): ReactElement {
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state.failedSaveCount > 0) editorRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state.failedSaveCount]);

  return (
    <section ref={editorRef} aria-label="Selection settings" className={`${CARD_CLASS} flex flex-col gap-5`}>
      {!canEdit && <p className={HELP_CLASS}>You can view these calculations. Changing them needs permission to edit products.</p>}
      <fieldset key={state.opened.selectionKey} className="min-w-0" disabled={!canEdit || state.isSaving}>
        <SelectionEditor draft={state.opened.draft} problems={state.shownProblems} canEdit={canEdit} onChange={state.changeDraft} focusAfterRender={focusAfterRender} />
      </fieldset>
      {canEdit && <SaveBar state={state} onCancel={onCancel} />}
    </section>
  );
}

function SaveBar({ state, onCancel }: { state: SelectionDraftState; onCancel: () => void }): ReactElement {
  const { savedText, failureText, isOutdated, isSaving, saveChanges } = state;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
      <p role="status" className={`${HELP_CLASS} empty:hidden`}>{savedText}</p>
      {failureText && <div className="basis-full text-right"><ErrorText>{failureText}</ErrorText></div>}
      {isOutdated && <p className={`basis-full text-right ${HELP_CLASS}`}>Someone else changed this selection. Cancel loads the latest and drops what you typed.</p>}
      <Button type="button" variant="secondary" disabled={isSaving} onClick={onCancel}>Cancel</Button>
      <Button type="button" disabled={isSaving} onClick={() => void saveChanges()}>{isSaving ? 'Saving...' : 'Save changes'}</Button>
    </div>
  );
}
