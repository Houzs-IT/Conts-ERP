import { useRef, useState, type ReactElement } from 'react';
import { Button } from '../../../../components/Button';
import { userErrorText } from '../../../../lib/error-sentences';
import { PAINTING_SUB_CATEGORY, type FormulaSettings } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import { changeMeasure, changeNumber, newPaintRow } from '../../paint/paintLineDraft';
import { PaintLineBlock } from '../../paint/PaintLineBlock';
import type { PaintCatalog, PaintLineDraft } from '../../paint/paintLineTypes';
import { settingsToTry, type SelectionDraft } from './calculationDraft';
import { CARD_CLASS, ErrorText, HEADING_CLASS, HELP_CLASS } from './fields';
import { PiecesTry } from './PiecesTry';
import { useTryCatalog } from './useTryCatalog';

export function TryPanel({ draft }: { draft: SelectionDraft }): ReactElement {
  const catalog = useRenovationCatalog();
  const shownLabel = draft.subCategories.map((code) => `Works - ${catalog.label(code)}`).join(', ');
  return (
    <div className={`${CARD_CLASS} flex min-w-0 flex-col gap-3`}>
      <div>
        <h2 className={HEADING_CLASS}>Try it on an order line</h2>
        <p className={HELP_CLASS}>What staff see in New SO and Edit SO.</p>
      </div>
      <strong className="break-words text-[13px] text-ink">{shownLabel || 'Nothing picked yet'}</strong>
      {!draft.subCategories.includes(PAINTING_SUB_CATEGORY) && <p className={HELP_CLASS}>Order lines only show painting for now.</p>}
      {draft.formulas.map((formula) => (
        <FormulaTry key={formula.id} lineName={shownLabel} hasMaterials={formula.subCategories.length > 0} settings={settingsToTry(draft, formula)} />
      ))}
    </div>
  );
}

function FormulaTry({ lineName, hasMaterials, settings }: { lineName: string; hasMaterials: boolean; settings: FormulaSettings | null }): ReactElement {
  const { catalog, failure, retry } = useTryCatalog(settings);
  if (!hasMaterials) return <p className={HELP_CLASS}>Add a sub-category first.</p>;
  if (failure && !catalog) {
    if ('status' in failure && failure.status === 403) return <p className={HELP_CLASS}>Trying it out needs project access. You can still edit and save here.</p>;
    return (
      <div className="flex flex-col items-start gap-2">
        <ErrorText>{userErrorText(failure, 'The preview could not be loaded. Try again.')}</ErrorText>
        <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
      </div>
    );
  }
  if (!catalog) return <p role="status" className={HELP_CLASS}>{settings ? 'Loading the preview...' : 'Finish the formula to see it here.'}</p>;
  if (catalog.paints.length > 0) {
    const rowShape = [catalog.paints.map(({ key }) => key), catalog.settings.measurements.map(({ key }) => key)];
    return <PaintTry key={JSON.stringify(rowShape)} lineName={lineName} catalog={catalog} />;
  }
  if (catalog.pieces.length > 0) return <PiecesTry catalog={catalog} />;
  return <p className={HELP_CLASS}>No SKUs in these sub-categories yet.</p>;
}

function withNewStartingValues(line: PaintLineDraft, before: FormulaSettings, after: FormulaSettings): PaintLineDraft {
  const rows = line.rows.map((row) => {
    const hasNewWaste = before.formula.wastePercent !== after.formula.wastePercent;
    const wasted = hasNewWaste ? changeMeasure(row, { sparePercent: String(after.formula.wastePercent) }) : row;
    return after.measurements.reduce((changed, { key, startsAt }) => (
      before.measurements.find((measurement) => measurement.key === key)?.startsAt === startsAt
        ? changed
        : changeNumber(changed, key, startsAt === null ? '' : String(startsAt))
    ), wasted);
  });
  return { ...line, rows };
}

function PaintTry({ lineName, catalog }: { lineName: string; catalog: PaintCatalog }): ReactElement {
  const lastRowId = useRef(1);
  const [lineDraft, setLineDraft] = useState<PaintLineDraft>(() => ({
    isCalculated: true, rows: [newPaintRow(1, catalog.paints[0].key, catalog.settings)],
  }));
  const [appliedSettings, setAppliedSettings] = useState(catalog.settings);
  if (appliedSettings !== catalog.settings) {
    setAppliedSettings(catalog.settings);
    setLineDraft(withNewStartingValues(lineDraft, appliedSettings, catalog.settings));
  }
  return (
    <PaintLineBlock
      lineName={lineName} draft={lineDraft} catalog={catalog} closedBy={null} canEdit unlistedTins={[]}
      onChange={setLineDraft} takeRowId={() => (lastRowId.current += 1)}
    />
  );
}
