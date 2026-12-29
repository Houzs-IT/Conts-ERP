import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { Button } from '../../../../components/Button';
import { useEscapeLayer } from '../../../../lib/escapeStack';
import { userErrorText } from '../../../../lib/error-sentences';
import { useDeleteMaterialCalculation, useMaterialCalculations, useSaveMaterialCalculation, type SavedMaterialCalculation } from '../../../../vendor/scm/lib/material-calculation-queries';
import styles from '../../Products.module.css';
import {
  findFormulaDraftProblems, findWorkDraftProblems, pickShownProblems, startFormulaDraft, startWorkDraft, workToSave,
  type Draft, type FormulaDraft, type WorkDraft,
} from './formulaDrafts';
import { countOf } from './formulaText';
import { FormulaEditor } from './FormulaEditor';
import { FormulaList, WorkList } from './FormulaLists';
import { WorkEditor } from './WorkEditor';
import { ErrorText, HELP_CLASS, ICON_BUTTON_CLASS } from './fields';

type TabId = 'formulas' | 'measurements';
interface Opened { draft: Draft; startedAs: string; works: readonly SavedMaterialCalculation[] }
interface Question { text: string; keepLabel: string; goLabel: string; confirm: () => void }

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [{ id: 'formulas', label: 'Formulas' }, { id: 'measurements', label: 'Measurements' }];
const STATUS_VISIBLE_MS = 5000;
class HalfMovedError extends Error {}
const NO_WORKS: readonly SavedMaterialCalculation[] = [];

const workOf = (draft: FormulaDraft, works: readonly SavedMaterialCalculation[]): SavedMaterialCalculation => works.find(({ id }) => id === draft.workId) ?? works[0];
const withoutFormula = (work: SavedMaterialCalculation, formulaId: string): SavedMaterialCalculation => ({ ...work, formulas: work.formulas.filter(({ id }) => id !== formulaId) });
const titleOf = (draft: Draft): string => (draft.type === 'formula'
  ? (draft.savedWorkId ? 'Edit formula' : 'New formula')
  : (draft.savedWork ? 'Edit work' : 'New work'));

export function MaterialFormulaSettings({ onClose }: { onClose: () => void }) {
  const calculations = useMaterialCalculations();
  const save = useSaveMaterialCalculation();
  const remove = useDeleteMaterialCalculation();
  const [activeTab, setActiveTab] = useState<TabId>('formulas');
  const [opened, setOpened] = useState<Opened | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [failedSaveCount, setFailedSaveCount] = useState(0);
  const [serverError, setServerError] = useState('');
  const [savedText, setSavedText] = useState('');
  const [searchText, setSearchText] = useState('');
  const drawerRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const leftRowIdRef = useRef<string | null>(null);
  const questionOpenerRef = useRef<Element | null>(null);

  const works = calculations.data?.calculations ?? NO_WORKS;
  const canEdit = calculations.data?.canEdit ?? false;
  const isSaving = save.isPending || remove.isPending;
  const draft = opened?.draft ?? null;
  const openedKey = draft && (draft.type === 'formula' ? draft.entry.id : draft.savedWork?.id ?? 'new-work');
  const problems = !opened ? {} : opened.draft.type === 'formula'
    ? findFormulaDraftProblems(opened.draft, workOf(opened.draft, opened.works))
    : findWorkDraftProblems(opened.draft, opened.works);
  const shownProblems = draft ? pickShownProblems(problems, draft, failedSaveCount > 0) : {};

  useEffect(() => {
    const openerElement = document.activeElement;
    return () => { if (openerElement instanceof HTMLElement) openerElement.focus(); };
  }, []);
  useEffect(() => {
    const firstControl = draft && titleOf(draft).startsWith('New') ? bodyRef.current?.querySelector<HTMLElement>('select, input') : null;
    const leftRow = openedKey ? null : bodyRef.current?.querySelector<HTMLElement>(`[data-row-id="${leftRowIdRef.current}"]`);
    bodyRef.current?.scrollTo(0, 0);
    if (leftRow) leftRow.focus();
    else (firstControl ?? titleRef.current)?.focus({ preventScroll: true });
    leftRowIdRef.current = openedKey;
  }, [openedKey]);
  useEffect(() => {
    if (failedSaveCount > 0) bodyRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [failedSaveCount]);
  useEffect(() => {
    if (question) drawerRef.current?.querySelector<HTMLElement>('[data-keep]')?.focus();
  }, [question]);
  useEffect(() => {
    if (!savedText) return undefined;
    const timer = window.setTimeout(() => setSavedText(''), STATUS_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [savedText]);

  const openDraft = (nextDraft: Draft | null): void => {
    setOpened(nextDraft && { draft: nextDraft, startedAs: JSON.stringify(nextDraft), works });
    setQuestion(null);
    setFailedSaveCount(0);
    setServerError('');
  };
  const changeDraft = (nextDraft: Draft): void => {
    setOpened(opened && { ...opened, draft: nextDraft });
    setServerError('');
  };
  const ask = (nextQuestion: Question): void => {
    questionOpenerRef.current = document.activeElement;
    setQuestion(nextQuestion);
  };
  const keepEditing = (): void => {
    const openerElement = questionOpenerRef.current;
    setQuestion(null);
    const target = openerElement?.closest('footer') ? titleRef.current : openerElement;
    if (target instanceof HTMLElement) target.focus();
  };
  const guardLeave = (leave: () => void): void => {
    if (isSaving) return;
    if (!opened || JSON.stringify(opened.draft) === opened.startedAs) leave();
    else ask({ text: 'Discard your changes?', keepLabel: 'Keep editing', goLabel: 'Discard changes', confirm: leave });
  };
  useEscapeLayer(() => {
    const focusedElement = document.activeElement;
    if (question) keepEditing();
    else if (focusedElement instanceof HTMLInputElement && focusedElement.type === 'search' && focusedElement.value) focusedElement.blur();
    else guardLeave(onClose);
  });
  const keepTabInside = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, select, textarea')].filter((control) => !control.matches(':disabled') && control.offsetParent);
    const edge = event.shiftKey ? controls.at(0) : controls.at(-1);
    if (document.activeElement !== edge) return;
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls.at(0))?.focus();
  };

  const writeAndClose = async (write: () => Promise<unknown>, doneText: string): Promise<void> => {
    setServerError('');
    setQuestion(null);
    try {
      await write();
      openDraft(null);
      setSavedText(doneText);
    } catch (failure) {
      if (failure instanceof HalfMovedError) openDraft(null);
      setServerError(userErrorText(failure, 'The formulas could not be saved. Try again.'));
    }
  };

  const saveFormula = async ({ entry, savedWorkId, workId }: FormulaDraft, openedWorks: readonly SavedMaterialCalculation[]): Promise<void> => {
    const savedEntry = { ...entry, name: entry.name.trim() };
    const targetWork = openedWorks.find(({ id }) => id === workId);
    const previousWork = openedWorks.find(({ id }) => id === savedWorkId);
    if (!targetWork) return;
    const isInTarget = targetWork.formulas.some(({ id }) => id === entry.id);
    await save.mutateAsync({ ...targetWork, formulas: isInTarget ? targetWork.formulas.map((formula) => (formula.id === entry.id ? savedEntry : formula)) : [...targetWork.formulas, savedEntry] });
    if (!previousWork || previousWork.id === workId) return;
    await save.mutateAsync(withoutFormula(previousWork, entry.id)).catch(() => {
      throw new HalfMovedError(`Saved under ${targetWork.name}, but it is still under ${previousWork.name} too. Delete it there.`);
    });
  };

  const saveDraft = (): void => {
    if (!opened) return;
    if (Object.keys(problems).length > 0) {
      setFailedSaveCount(failedSaveCount + 1);
      return;
    }
    const { draft: ready, works: openedWorks } = opened;
    if (ready.type === 'formula') void writeAndClose(() => saveFormula(ready, openedWorks), `Saved ${ready.entry.name.trim()}.`);
    else void writeAndClose(() => save.mutateAsync(workToSave(ready)), `Saved ${ready.name.trim()}.`);
  };

  const askToDeleteFormula = ({ savedWorkId, entry }: FormulaDraft): void => {
    const savedWork = opened?.works.find(({ id }) => id === savedWorkId);
    const savedEntry = savedWork?.formulas.find(({ id }) => id === entry.id);
    if (!savedWork || !savedEntry) return;
    ask({
      text: `Delete ${savedEntry.name}? Order lines will stop working out ${countOf(savedEntry.skuCodes.length, 'SKU')}.`, keepLabel: 'Keep formula', goLabel: 'Delete formula',
      confirm: () => void writeAndClose(() => save.mutateAsync(withoutFormula(savedWork, entry.id)), `Deleted ${savedEntry.name}.`),
    });
  };
  const askToDeleteWork = ({ savedWork }: WorkDraft): void => {
    if (!savedWork) return;
    ask({
      text: `Delete ${savedWork.name}? This also deletes ${countOf(savedWork.formulas.length, 'formula')}.`, keepLabel: 'Keep work', goLabel: 'Delete work',
      confirm: () => void writeAndClose(() => remove.mutateAsync(savedWork.id), `Deleted ${savedWork.name}.`),
    });
  };
  const askToDelete = draft?.type === 'formula' && draft.savedWorkId ? () => askToDeleteFormula(draft)
    : draft?.type === 'work' && draft.savedWork ? () => askToDeleteWork(draft) : null;

  const renderList = () => {
    if (calculations.isLoading) return <p role="status" className={HELP_CLASS}>Loading the formulas...</p>;
    if (calculations.error && !calculations.data) return <ErrorText>{userErrorText(calculations.error, 'Could not load the formulas. Close this and try again.')}</ErrorText>;
    return (
      <>
        {serverError && <ErrorText>{serverError}</ErrorText>}
        {!canEdit && <p className={HELP_CLASS}>You can view these formulas. Changing them needs permission to edit products.</p>}
        {activeTab === 'measurements' && <WorkList works={works} onOpen={canEdit ? (work) => openDraft(startWorkDraft(work)) : null} />}
        {activeTab === 'formulas' && works.length > 0 && <FormulaList works={works} searchText={searchText} onSearch={setSearchText} onOpen={canEdit ? (work, formula) => openDraft(startFormulaDraft(work, formula)) : null} />}
        {activeTab === 'formulas' && works.length === 0 && (
          <div className="flex flex-col items-start gap-3">
            <p className={HELP_CLASS}>{canEdit ? 'No formulas yet. Start with a work, like Plaster ceiling, and what staff type for it.' : 'No formulas yet.'}</p>
            {canEdit && <Button onClick={() => { setActiveTab('measurements'); openDraft(startWorkDraft(null)); }}>Add the first work</Button>}
          </div>
        )}
      </>
    );
  };

  return (
    <div className={styles.drawerBackdrop} onClick={() => guardLeave(onClose)}>
      <aside ref={drawerRef} className={`${styles.drawer} max-md:!w-full max-md:!rounded-none`} role="dialog" aria-modal="true" aria-label="Raw material formulas" onKeyDown={keepTabInside} onClick={(event) => event.stopPropagation()}>
        <header className={`${styles.drawerHeader} !border-b-0 !py-2`}>
          <h2 ref={titleRef} tabIndex={-1} className={`${styles.drawerTitle} outline-none`}>Raw material formulas</h2>
          <button type="button" aria-label="Close" className={ICON_BUTTON_CLASS} onClick={() => guardLeave(onClose)}><X size={16} strokeWidth={1.75} /></button>
        </header>
        <div role="group" aria-label="Show" className="flex gap-1 border-b border-border bg-surface px-3">
          {TABS.map(({ id, label }) => (
            <button
              key={id} type="button" aria-pressed={activeTab === id}
              className={`min-h-10 shrink-0 border-b-2 px-3 text-[13px] font-semibold max-md:min-h-11 ${activeTab === id ? 'border-primary text-ink' : 'border-transparent text-ink-secondary hover:text-ink'}`}
              onClick={() => { if (id !== activeTab || draft) guardLeave(() => { setActiveTab(id); openDraft(null); }); }}
            >
              {label}
            </button>
          ))}
          <p role="status" className="ms-auto min-w-0 self-center truncate rounded-md bg-synced-bg px-2 py-1 text-[12px] font-semibold text-synced empty:hidden">{savedText}</p>
        </div>
        <div ref={bodyRef} className={`${styles.drawerBody} [&>*]:shrink-0`}>
          <p className={`rounded-md border border-border bg-surface p-3 ${HELP_CLASS}`}>
            <strong className="text-ink">Painting needs nothing here.</strong> On the sales order, press Add paint under the painting line. Tin prices and sqft cover come from each paint SKU.
          </p>
          {!opened && renderList()}
          {opened && draft && (
            <fieldset key={openedKey} disabled={isSaving} className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-[13px] font-semibold text-ink-secondary hover:text-ink max-md:min-h-11" onClick={() => guardLeave(() => openDraft(null))}>
                  <ArrowLeft size={15} strokeWidth={1.75} /> {draft.type === 'formula' ? 'All formulas' : 'All works'}
                </button>
                <h3 className="text-[15px] font-bold text-ink">{titleOf(draft)}</h3>
              </div>
              {draft.type === 'formula'
                ? <FormulaEditor draft={draft} works={opened.works} problems={shownProblems} onChange={changeDraft} />
                : <WorkEditor draft={draft} works={opened.works} problems={shownProblems} onChange={changeDraft} />}
            </fieldset>
          )}
        </div>
        {draft && (
          <footer className={`${styles.drawerFooter} flex-wrap items-center !px-4 max-md:!px-3`}>
            {question ? (
              <div role="alertdialog" aria-label={question.text} className="flex w-full flex-wrap justify-end gap-2 rounded-md bg-err-bg p-3">
                <p className="basis-full text-[13px] font-semibold text-ink">{question.text}</p>
                <Button variant="secondary" data-keep onClick={keepEditing}>{question.keepLabel}</Button>
                <Button variant="danger" onClick={question.confirm}>{question.goLabel}</Button>
              </div>
            ) : (
              <>
                {(serverError || Object.keys(shownProblems).length > 0 && failedSaveCount > 0) && (
                  <div className="basis-full text-right"><ErrorText>{serverError || 'Not saved. Fix the field marked in red.'}</ErrorText></div>
                )}
                {askToDelete && <Button variant="danger" className="!me-auto !border-transparent !bg-transparent !px-2" disabled={isSaving} onClick={askToDelete}>{draft.type === 'formula' ? 'Delete formula' : 'Delete work'}</Button>}
                <Button variant="secondary" disabled={isSaving} onClick={() => guardLeave(() => openDraft(null))}>Cancel</Button>
                <Button disabled={isSaving} onClick={saveDraft}>{isSaving ? 'Saving...' : 'Save changes'}</Button>
              </>
            )}
          </footer>
        )}
      </aside>
    </div>
  );
}
