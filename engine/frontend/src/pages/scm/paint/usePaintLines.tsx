import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { userErrorText } from '../../../lib/error-sentences';
import { PaintLineBlock } from './PaintLineBlock';
import { draftFromSaved, isSameDraft, lineProblem, toSaveRequest } from './paintLineDraft';
import { linePaintsKey, savePaintLine, useLinePaints, usePaintCatalog } from './paintLineQueries';
import type { PaintLineDraft } from './paintLineTypes';

interface EditedPaintLine { baseline: PaintLineDraft; draft: PaintLineDraft; closedBy: string | null }
type EditedPaintLines = Partial<Record<string, EditedPaintLine>>;
type PaintSaveOutcome = { ok: true; savedCount: number } | { ok: false; message: string };

interface PaintLinesOptions { projectId: number | null; docNo: string; isEditing: boolean; canWrite: boolean }

export function usePaintLines({ projectId, docNo, isEditing, canWrite }: PaintLinesOptions): {
  renderBlock: (itemId: string, lineName: string) => ReactNode;
  findProblem: (keptItemIds: readonly string[], nameOf: (itemId: string) => string) => string;
  hasChanges: (keptItemIds: readonly string[]) => boolean;
  save: (keptItemIds: readonly string[]) => Promise<PaintSaveOutcome>;
} {
  const queryClient = useQueryClient();
  const isEnabled = isEditing && projectId !== null;
  const linesQuery = useLinePaints(projectId, docNo, isEnabled);
  const savedLines = isEnabled ? linesQuery.data?.lines : undefined;
  const catalogQuery = usePaintCatalog(isEnabled && Object.keys(savedLines ?? {}).length > 0);
  const catalog = catalogQuery.data;
  const [editedLines, setEditedLines] = useState<EditedPaintLines>({});
  const lastRowId = useRef(0);
  const lineNames = useRef<Record<string, string>>({});
  const takeRowId = useCallback((): number => (lastRowId.current += 1), []);

  useEffect(() => () => setEditedLines({}), [isEditing, docNo]);

  useEffect(() => {
    if (!isEnabled) return;
    return () => {
      queryClient.removeQueries({ queryKey: linePaintsKey(projectId, docNo) });
    };
  }, [isEnabled, projectId, docNo, queryClient]);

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

  const changedLines = (keptItemIds: readonly string[]): Array<[string, EditedPaintLine]> =>
    keptItemIds.flatMap((itemId): Array<[string, EditedPaintLine]> => {
      const line = editedLines[itemId];
      return line && !isSameDraft(line.baseline, line.draft) ? [[itemId, line]] : [];
    });

  const renderBlock = (itemId: string, lineName: string): ReactNode => {
    if (!savedLines || !(itemId in savedLines)) return null;
    lineNames.current[itemId] = lineName;
    const line = editedLines[itemId];
    if (!line || !catalog) {
      return (
        <p role="status" className="text-[12px] text-ink-secondary">
          {catalogQuery.isError ? 'Raw materials could not be loaded. Refresh the page to try again.' : 'Loading raw materials…'}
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
        unlistedTins={savedLines[itemId]?.unlistedTins ?? []}
        onChange={(draft: PaintLineDraft) => setEditedLines((current) => ({ ...current, [itemId]: { ...line, ...current[itemId], draft } }))}
        takeRowId={takeRowId}
      />
    );
  };

  const findProblem = (keptItemIds: readonly string[], nameOf: (itemId: string) => string): string => {
    if (!catalog) return '';
    for (const [itemId, line] of changedLines(keptItemIds)) {
      const problem = lineProblem(line.draft, catalog.paints, nameOf(itemId));
      if (problem) return problem;
    }
    return '';
  };

  const save = async (keptItemIds: readonly string[]): Promise<PaintSaveOutcome> => {
    const pendingLines = changedLines(keptItemIds);
    if (pendingLines.length === 0 || projectId === null || !catalog) return { ok: true, savedCount: 0 };
    let savedCount = 0;
    try {
      for (const [itemId, line] of pendingLines) {
        try {
          await savePaintLine(projectId, itemId, toSaveRequest(line.draft, catalog.paints));
        } catch (error) {
          const reason = userErrorText(error, 'Check your connection and try again.');
          return { ok: false, message: `Raw materials for ${lineNames.current[itemId] ?? 'a line'}: ${reason}` };
        }
        savedCount += 1;
        setEditedLines((current) => ({ ...current, [itemId]: { ...line, ...current[itemId], baseline: line.draft } }));
      }
      return { ok: true, savedCount };
    } finally {
      void queryClient.invalidateQueries({ queryKey: linePaintsKey(projectId, docNo) });
    }
  };

  return { renderBlock, findProblem, hasChanges: (keptItemIds) => changedLines(keptItemIds).length > 0, save };
}
