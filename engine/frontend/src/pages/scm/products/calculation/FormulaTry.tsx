import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import { userErrorText } from '../../../../lib/error-sentences';
import { settingsForFormula, type CalculationSettings } from '../../../../vendor/shared/material-formula';
import { newPaintRow } from '../../paint/paintLineDraft';
import { PaintLineBlock } from '../../paint/PaintLineBlock';
import type { PaintCatalog, PaintLineDraft } from '../../paint/paintLineTypes';
import { BUTTON_CLASS, ErrorText, HELP_CLASS } from './fields';
import { PiecesTry, type PiecesInput } from './PiecesTry';
import { adjustPreviewLine, pickStartingPaint } from './previewLine';
import { useTryCatalog } from './useTryCatalog';

function findBlocker(hasMaterials: boolean, settings: CalculationSettings | null, canEdit: boolean): string {
  if (!hasMaterials) return canEdit ? 'Add a sub-category first.' : 'No raw material sub-category yet.';
  if (settings) return '';
  return canEdit ? 'Finish the formula to see it here.' : 'This formula is not finished.';
}

export function FormulaTry({ previewId, lineName, isPainting, hasMaterials, settings, canEdit, pieces, onPiecesShown }: {
  previewId: string;
  lineName: string;
  isPainting: boolean;
  hasMaterials: boolean;
  settings: CalculationSettings | null;
  canEdit: boolean;
  pieces: PiecesInput;
  onPiecesShown: (previewId: string, isShown: boolean) => void;
}): ReactElement {
  const { catalog, failure, retry } = useTryCatalog(settings);
  const blocker = findBlocker(hasMaterials, settings, canEdit);
  const isHidden = blocker !== '' || failure !== null;
  const isPiecesShown = !isHidden && !isPainting && catalog !== undefined && catalog.paints.length === 0 && catalog.pieces.length > 0;
  useEffect(() => {
    onPiecesShown(previewId, isPiecesShown);
    return () => onPiecesShown(previewId, false);
  }, [previewId, isPiecesShown, onPiecesShown]);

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
  if (isPainting) return <p className={HELP_CLASS}>No paint to show yet.</p>;
  return <PiecesTry catalog={catalog} settings={settingsForFormula(catalog.settings, undefined)} input={pieces} />;
}

function PreviewFailure({ failure, canEdit, onRetry }: { failure: Error; canEdit: boolean; onRetry: () => void }): ReactElement {
  if ('status' in failure && failure.status === 403) {
    return <p className={HELP_CLASS}>Preview needs project access.{canEdit ? ' Editing still works.' : ''}</p>;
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
  const [lineDraft, setLineDraft] = useState<PaintLineDraft>(() => {
    const { key, formulaId } = pickStartingPaint(catalog.paints);
    return { isCalculated: true, rows: [newPaintRow(1, key, settingsForFormula(catalog.settings, formulaId))] };
  });
  const [appliedCatalog, setAppliedCatalog] = useState(catalog);
  if (appliedCatalog !== catalog) {
    setAppliedCatalog(catalog);
    setLineDraft(adjustPreviewLine(lineDraft, appliedCatalog, catalog));
  }
  return (
    <PaintLineBlock
      lineName={lineName} draft={lineDraft} catalog={catalog} closedBy={null} canEdit unlistedTins={[]}
      onChange={setLineDraft} takeRowId={() => (lastRowId.current += 1)}
    />
  );
}
