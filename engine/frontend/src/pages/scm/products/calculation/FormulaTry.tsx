import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import { userErrorText } from '../../../../lib/error-sentences';
import type { FormulaSettings } from '../../../../vendor/shared/material-formula';
import { newPaintRow } from '../../paint/paintLineDraft';
import { PaintLineBlock } from '../../paint/PaintLineBlock';
import type { PaintCatalog, PaintLineDraft } from '../../paint/paintLineTypes';
import { BUTTON_CLASS, ErrorText, HELP_CLASS } from './fields';
import { PiecesTry, type PiecesInput } from './PiecesTry';
import { adjustPreviewLine, pickStartingPaint } from './previewLine';
import { useTryCatalog } from './useTryCatalog';

function findBlocker(hasMaterials: boolean, settings: FormulaSettings | null, canEdit: boolean): string {
  if (!hasMaterials) return canEdit ? 'Add a sub-category first.' : 'No raw material sub-category yet.';
  if (settings) return '';
  return canEdit ? 'Finish the formula to see it here.' : 'This formula is not finished.';
}

export function FormulaTry({ formulaId, lineName, isPainting, hasMaterials, settings, canEdit, pieces, onPiecesShown }: {
  formulaId: string;
  lineName: string;
  isPainting: boolean;
  hasMaterials: boolean;
  settings: FormulaSettings | null;
  canEdit: boolean;
  pieces: PiecesInput;
  onPiecesShown: (formulaId: string, isShown: boolean) => void;
}): ReactElement {
  const { catalog, failure, retry } = useTryCatalog(settings);
  const blocker = findBlocker(hasMaterials, settings, canEdit);
  const isHidden = blocker !== '' || failure !== null;
  const isPiecesShown = !isHidden && !isPainting && catalog !== undefined && catalog.paints.length === 0 && catalog.pieces.length > 0;
  useEffect(() => {
    onPiecesShown(formulaId, isPiecesShown);
    return () => onPiecesShown(formulaId, false);
  }, [formulaId, isPiecesShown, onPiecesShown]);

  return (
    <>
      {blocker && <p className={HELP_CLASS}>{blocker}</p>}
      {!blocker && failure && <PreviewFailure failure={failure} canEdit={canEdit} onRetry={retry} />}
      {!isHidden && !catalog && <p role="status" className={HELP_CLASS}>Loading the preview...</p>}
      {catalog && (
        <div hidden={isHidden}>
          <CatalogPreview lineName={lineName} isPainting={isPainting} catalog={catalog} pieces={pieces} />
        </div>
      )}
    </>
  );
}

function CatalogPreview({ lineName, isPainting, catalog, pieces }: {
  lineName: string;
  isPainting: boolean;
  catalog: PaintCatalog;
  pieces: PiecesInput;
}): ReactElement {
  if (catalog.paints.length > 0) return <PaintTry lineName={lineName} catalog={catalog} />;
  if (catalog.pieces.length === 0) return <p className={HELP_CLASS}>No SKUs in these sub-categories yet.</p>;
  if (isPainting) return <p className={HELP_CLASS}>No paint to show on the order line yet.</p>;
  return <PiecesTry catalog={catalog} input={pieces} />;
}

function PreviewFailure({ failure, canEdit, onRetry }: { failure: Error; canEdit: boolean; onRetry: () => void }): ReactElement {
  if ('status' in failure && failure.status === 403) {
    return <p className={HELP_CLASS}>Trying it out needs project access.{canEdit ? ' You can still edit and save here.' : ''}</p>;
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <ErrorText>{userErrorText(failure, 'The preview could not be loaded. Try again.')}</ErrorText>
      <Button type="button" variant="secondary" className={BUTTON_CLASS} onClick={onRetry}>Try again</Button>
    </div>
  );
}

function PaintTry({ lineName, catalog }: { lineName: string; catalog: PaintCatalog }): ReactElement {
  const lastRowId = useRef(1);
  const [lineDraft, setLineDraft] = useState<PaintLineDraft>(() => ({
    isCalculated: true, rows: [newPaintRow(1, pickStartingPaint(catalog.paints).key, catalog.settings)],
  }));
  const [appliedCatalog, setAppliedCatalog] = useState(catalog);
  if (appliedCatalog !== catalog) {
    setAppliedCatalog(catalog);
    setLineDraft(adjustPreviewLine(lineDraft, appliedCatalog.settings, catalog));
  }
  return (
    <PaintLineBlock
      lineName={lineName} draft={lineDraft} catalog={catalog} closedBy={null} canEdit unlistedTins={[]}
      onChange={setLineDraft} takeRowId={() => (lastRowId.current += 1)}
    />
  );
}
