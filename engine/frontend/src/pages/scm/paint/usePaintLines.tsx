import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { userErrorText } from '../../../lib/error-sentences';
import { PaintLineBlock } from './PaintLineBlock';
import { catalogForItem, draftFromSaved, isSameDraft, lineProblem, toSaveRequest } from './paintLineDraft';
import { linePaintsKey, savePaintLine, useLinePaints, usePaintCatalogs } from './paintLineQueries';
import type { PaintCatalog, PaintLineDraft } from './paintLineTypes';
import { readStoredDraft } from './storedPaintDraft';

interface EditedPaintLine { baseline: PaintLineDraft; draft: PaintLineDraft; closedBy: string | null }
type EditedPaintLines = Partial<Record<string, EditedPaintLine>>;
type PaintSaveOutcome = { ok: true; savedCount: number } | { ok: false; message: string };

const blankLine = (): EditedPaintLine => {
  const draft: PaintLineDraft = { isCalculated: false, rows: [] };
  return { baseline: draft, draft, closedBy: null };
};

export type PaintDrafts = Partial<Record<string, PaintLineDraft>>;
interface PaintLinesOptions { projectId: number | null; docNo: string | null; isEditing: boolean; canWrite: boolean }

export function usePaintLines({ projectId, docNo, isEditing, canWrite }: PaintLinesOptions): {
  renderBlock: (itemId: string, lineName: string) => ReactNode;
  renderNewBlock: (lineKey: string, itemCode: string, lineName: string) => ReactNode;
  isNewPaintLine: (itemCode: string) => boolean;
  saveNewLine: (lineKey: string, itemCode: string, savedItemId: string | null, lineName: string) => Promise<string>;
  findProblem: (keptItemIds: readonly string[], nameOf: (itemId: string) => string) => string;
  hasChanges: (keptItemIds: readonly string[]) => boolean;
  save: (keptItemIds: readonly string[]) => Promise<PaintSaveOutcome>;
  unsavedDrafts: PaintDrafts;
  restoreDrafts: (drafts: PaintDrafts | undefined) => void;
} {
  const queryClient = useQueryClient();
  const isNewOrder = docNo === null;
  const isSavedOrder = isEditing && projectId !== null && !isNewOrder;
  const isEnabled = isSavedOrder || (isEditing && isNewOrder);
  const linesQuery = useLinePaints(projectId, docNo, isSavedOrder);
  const savedLines = isSavedOrder ? linesQuery.data?.lines : undefined;
  const catalogsQuery = usePaintCatalogs(isEnabled);
  const catalogs = catalogsQuery.data;
  const [editedLines, setEditedLines] = useState<EditedPaintLines>({});
  const lastRowId = useRef(0);
  const lineNames = useRef<Record<string, string>>({});
  const newLineItemCodes = useRef<Partial<Record<string, string>>>({});
  const takeRowId = useCallback((): number => (lastRowId.current += 1), []);

  useEffect(() => () => setEditedLines({}), [isEditing, docNo]);

  useEffect(() => {
    if (!isEditing || projectId === null || docNo === null) return;
    return () => {
      queryClient.removeQueries({ queryKey: linePaintsKey(projectId, docNo) });
    };
  }, [isEditing, projectId, docNo, queryClient]);

  useEffect(() => {
    if (!savedLines) return;
    setEditedLines((current) => {
      const unseeded = Object.entries(savedLines).filter(([itemId]) => !(itemId in current));
      if (unseeded.length === 0) return current;
      const seeded = unseeded.map(([itemId, saved]) => {
        const draft = draftFromSaved(saved, takeRowId);
        return [itemId, { baseline: draft, draft, closedBy: saved.closedBy }] as const;
      });
      return { ...current, ...Object.fromEntries(seeded) };
    });
  }, [savedLines, takeRowId]);

  const itemCodeOf = (lineId: string): string => savedLines?.[lineId]?.itemCode ?? newLineItemCodes.current[lineId] ?? '';
  const catalogOfLine = (lineId: string): PaintCatalog | undefined => catalogs && catalogForItem(catalogs, itemCodeOf(lineId));

  const isChanged = (lineId: string, { baseline, draft }: EditedPaintLine): boolean => {
    const catalog = catalogOfLine(lineId);
    return catalog ? !isSameDraft(baseline, draft, catalog) : baseline !== draft;
  };

  const changedLines = (keptItemIds: readonly string[]): Array<[string, EditedPaintLine]> =>
    keptItemIds.flatMap((itemId): Array<[string, EditedPaintLine]> => {
      const line = editedLines[itemId];
      return line && isChanged(itemId, line) ? [[itemId, line]] : [];
    });

  const missingListMessage = catalogsQuery.isError
    ? 'Paint could not be loaded. Refresh the page, then save.'
    : 'Paint is still loading. Try again in a moment.';

  const isNewPaintLine = (itemCode: string): boolean =>
    isEnabled && canWrite && (catalogs?.paintingCodes.includes(itemCode.trim()) ?? false);

  const renderLine = (lineId: string, lineName: string, line: EditedPaintLine | undefined): ReactNode => {
    const catalog = catalogOfLine(lineId);
    if (!line || !catalog) {
      return (
        <p role="status" className="text-[12px] text-ink-secondary">
          {catalogsQuery.isError ? 'Raw materials could not be loaded. Refresh the page to try again.' : 'Loading raw materials…'}
        </p>
      );
    }
    return (
      <PaintLineBlock
        lineName={lineName}
        draft={line.draft}
        catalog={catalog}
        closedBy={line.closedBy}
        canEdit={canWrite}
        unlistedTins={savedLines?.[lineId]?.unlistedTins ?? []}
        onChange={(draft: PaintLineDraft) => setEditedLines((current) => ({ ...current, [lineId]: { ...line, ...current[lineId], draft } }))}
        takeRowId={takeRowId}
      />
    );
  };

  const renderBlock = (itemId: string, lineName: string): ReactNode => {
    if (!savedLines || !(itemId in savedLines)) return null;
    lineNames.current[itemId] = lineName;
    return renderLine(itemId, lineName, editedLines[itemId]);
  };

  const renderNewBlock = (lineKey: string, itemCode: string, lineName: string): ReactNode => {
    newLineItemCodes.current[lineKey] = itemCode;
    return isNewPaintLine(itemCode) ? renderLine(lineKey, lineName, editedLines[lineKey] ?? blankLine()) : null;
  };

  const saveNewLine = async (lineKey: string, itemCode: string, savedItemId: string | null, lineName: string): Promise<string> => {
    newLineItemCodes.current[lineKey] = itemCode;
    const catalog = catalogOfLine(lineKey);
    if (!catalog) return isEnabled && changedLines([lineKey]).length > 0 ? `${lineName}: ${missingListMessage}` : '';
    const pendingLine = isNewPaintLine(itemCode) ? changedLines([lineKey]).at(0) : undefined;
    if (!pendingLine || projectId === null) return '';
    if (savedItemId === null) return `${lineName}: the paint was not saved because the new line is not on the order yet.`;
    try {
      await savePaintLine(projectId, savedItemId, toSaveRequest(pendingLine[1].draft, catalog));
      return '';
    } catch (error) {
      return `${lineName}: the line is saved, but its paint is not. ${userErrorText(error, 'Check your connection.')} Press Edit and add the paint again.`;
    }
  };

  const findProblem = (keptItemIds: readonly string[], nameOf: (itemId: string) => string): string => {
    if (!catalogs) return isEnabled && changedLines(Object.keys(editedLines)).length > 0 ? missingListMessage : '';
    for (const [itemId, line] of changedLines(keptItemIds)) {
      const problem = lineProblem(line.draft, catalogForItem(catalogs, itemCodeOf(itemId)), nameOf(itemId));
      if (problem) return problem;
    }
    return '';
  };

  const save = async (keptItemIds: readonly string[]): Promise<PaintSaveOutcome> => {
    const pendingLines = changedLines(keptItemIds);
    if (pendingLines.length === 0 || projectId === null) return { ok: true, savedCount: 0 };
    if (!catalogs) return { ok: false, message: missingListMessage };
    let savedCount = 0;
    try {
      for (const [itemId, line] of pendingLines) {
        try {
          await savePaintLine(projectId, itemId, toSaveRequest(line.draft, catalogForItem(catalogs, itemCodeOf(itemId))));
        } catch (error) {
          const reason = userErrorText(error, 'Check your connection and try again.');
          return { ok: false, message: `Raw materials for ${lineNames.current[itemId] ?? 'a line'}: ${reason}` };
        }
        savedCount += 1;
        setEditedLines((current) => ({ ...current, [itemId]: { ...line, ...current[itemId], baseline: line.draft } }));
      }
      return { ok: true, savedCount };
    } finally {
      if (docNo !== null) void queryClient.invalidateQueries({ queryKey: linePaintsKey(projectId, docNo) });
    }
  };

  const unsavedDrafts: PaintDrafts = Object.fromEntries(changedLines(Object.keys(editedLines)).map(([lineId, { draft }]) => [lineId, draft]));

  const restoreDrafts = (drafts: PaintDrafts | undefined): void => {
    const restored = Object.entries(drafts ?? {}).flatMap(([lineId, stored]) => {
      const draft = readStoredDraft(stored, takeRowId);
      return draft ? [[lineId, { ...blankLine(), draft }] as const] : [];
    });
    setEditedLines(Object.fromEntries(restored));
  };

  return { unsavedDrafts, restoreDrafts, renderBlock, renderNewBlock, isNewPaintLine, saveNewLine, findProblem, hasChanges: (keptItemIds) => changedLines(keptItemIds).length > 0, save };
}
