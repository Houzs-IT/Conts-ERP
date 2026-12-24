import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  cascadeMasterVariants,
  CASCADE_CATEGORIES,
  type MasterVariantSnapshot,
} from '../../vendor/scm/lib/so-variant-cascade';
import type { SoLineDraft } from '../../vendor/scm/components/SoLineCard';
import { cascadeStagedDeliveryDate, type StagedAddLine } from './so-add-lines';

export function useSoVariantCascade(args: {
  isEditing: boolean;
  orderedIds: readonly string[];
  editingDrafts: Record<string, SoLineDraft>;
  addingDrafts: StagedAddLine[];
  frozenIds: ReadonlySet<string>;
  setEditingDrafts: Dispatch<SetStateAction<Record<string, SoLineDraft>>>;
  setAddingDrafts: Dispatch<SetStateAction<StagedAddLine[]>>;
}): void {
  const {
    isEditing, orderedIds, editingDrafts, addingDrafts, frozenIds,
    setEditingDrafts, setAddingDrafts,
  } = args;

  const masterSnapshotRef = useRef<MasterVariantSnapshot>({});

  useEffect(() => {
    if (!isEditing) { masterSnapshotRef.current = {}; return; }

    const editIds = orderedIds.filter((id) => id in editingDrafts);
    const lines = [
      ...editIds.map((id) => ({
        category: editingDrafts[id]!.itemGroup,
        variants: editingDrafts[id]!.variants,
      })),
      ...addingDrafts.map((row) => ({
        category: row.draft.itemGroup,
        variants: row.draft.variants,
      })),
    ];
    if (lines.length === 0) return;

    const { variants, masters } = cascadeMasterVariants(
      lines, masterSnapshotRef.current, CASCADE_CATEGORIES,
    );
    masterSnapshotRef.current = masters;

    setEditingDrafts((prev) => {
      const next: Record<string, SoLineDraft> = { ...prev };
      editIds.forEach((id, i) => {
        const v = variants[i]!;
        if (v === lines[i]!.variants || frozenIds.has(id) || !(id in prev)) return;
        next[id] = { ...prev[id]!, variants: v };
      });
      return editIds.some((id) => next[id] !== prev[id]) ? next : prev;
    });

    setAddingDrafts((prev) => {
      const next = prev.map((row, j) => {
        const v = variants[editIds.length + j]!;
        return v === row.draft.variants ? row : { ...row, draft: { ...row.draft, variants: v } };
      });
      return next.some((row, j) => row !== prev[j]) ? next : prev;
    });
    // editingDrafts / addingDrafts identity change is what re-runs this; frozenIds
    // and the setters are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing, orderedIds, editingDrafts, addingDrafts]);
}

export function useSoLineDeliveryDateCascade(
  setEditingDrafts: Dispatch<SetStateAction<Record<string, SoLineDraft>>>,
  setAddingDrafts: Dispatch<SetStateAction<StagedAddLine[]>>,
  frozenIdsRef: MutableRefObject<ReadonlySet<string>>,
): (date: string) => void {
  return useCallback((date: string) => {
    const next = date || null;
    setEditingDrafts((prev) => {
      let changed = false;
      const out: Record<string, SoLineDraft> = {};
      for (const [id, d] of Object.entries(prev)) {
        if (!d.lineDeliveryDateOverridden && d.lineDeliveryDate !== next && !frozenIdsRef.current.has(id)) {
          out[id] = { ...d, lineDeliveryDate: next };
          changed = true;
        } else {
          out[id] = d;
        }
      }
      return changed ? out : prev;
    });
    setAddingDrafts((prev) => cascadeStagedDeliveryDate(prev, next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
