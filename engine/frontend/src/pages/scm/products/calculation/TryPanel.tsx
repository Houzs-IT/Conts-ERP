import { useCallback, useState, type ReactElement } from 'react';
import { PAINTING_SUB_CATEGORY } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { previewGroups, readTypedNumber, settingsToTry, type NumberDraft, type SelectionDraft } from './calculationDraft';
import { CARD_CLASS, HEADING_CLASS, HELP_CLASS } from './fields';
import { FormulaTry } from './FormulaTry';
import { PiecesControls, type PiecesInput } from './PiecesTry';

export function TryPanel({ draft, canEdit }: { draft: SelectionDraft; canEdit: boolean }): ReactElement {
  const catalog = useRenovationCatalog();
  const shownLabel = draft.subCategories.map((code) => `Works - ${catalog.label(code)}`).join(', ');
  const isPainting = draft.subCategories.includes(PAINTING_SUB_CATEGORY);
  const { pieces, controls, reportPieces } = usePiecesInput(draft.measurements);
  return (
    <div className={`${CARD_CLASS} flex min-w-0 flex-col gap-3`}>
      <h2 className={HEADING_CLASS}>Try it on an order line</h2>
      <strong className="break-words text-[13px] text-ink">{shownLabel || 'Nothing picked yet'}</strong>
      {!isPainting && <p className={HELP_CLASS}>Order lines only show painting for now.</p>}
      {controls}
      {previewGroups(draft).map(({ previewId, formulas }) => (
        <FormulaTry
          key={previewId} previewId={previewId} lineName={shownLabel} isPainting={isPainting} hasMaterials={formulas.length > 0}
          settings={settingsToTry(draft, formulas)} canEdit={canEdit} pieces={pieces} onPiecesShown={reportPieces}
        />
      ))}
    </div>
  );
}

function usePiecesInput(measurements: readonly NumberDraft[]): {
  pieces: PiecesInput;
  controls: ReactElement | null;
  reportPieces: (previewId: string, isShown: boolean) => void;
} {
  const [shownIds, setShownIds] = useState<readonly string[]>([]);
  const [isCalculated, setIsCalculated] = useState(true);
  const [typedTexts, setTypedTexts] = useState<Readonly<Record<string, string>>>({});
  const reportPieces = useCallback((previewId: string, isShown: boolean): void => {
    setShownIds((ids) => (isShown ? [...ids.filter((id) => id !== previewId), previewId] : ids.filter((id) => id !== previewId)));
  }, []);
  const readings = measurements.map(({ key, startsText }) => ({ key, ...readTypedNumber(typedTexts[key] ?? startsText) }));
  return {
    reportPieces,
    pieces: {
      isCalculated,
      numbers: Object.fromEntries(readings.map(({ key, amount }) => [key, amount])),
      hasRefused: readings.some(({ message }) => message !== ''),
    },
    controls: shownIds.length === 0 ? null : (
      <PiecesControls
        measurements={measurements} typedTexts={typedTexts} isCalculated={isCalculated} onCalculated={setIsCalculated}
        onType={(key, typed) => setTypedTexts({ ...typedTexts, [key]: typed })}
      />
    ),
  };
}
