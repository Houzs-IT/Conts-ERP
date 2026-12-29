import { useState, type ReactElement } from 'react';
import { fmtMoneySen } from '@2990s/shared';
import type { FormulaSettings } from '../../../../vendor/shared/material-formula';
import { useRenovationCatalog } from '../../../../vendor/scm/lib/renovation-catalog-queries';
import type { PaintCatalog, PieceSku } from '../../paint/paintLineTypes';
import { readTypedNumber, type NumberDraft } from './calculationDraft';
import { Field, HELP_CLASS, INPUT_CLASS, SELECT_CLASS } from './fields';
import { answerPieces, type TypedEntry } from './pieceAnswer';

const WARNING_CLASS = 'rounded-md bg-warning-bg px-3 py-2 text-[13px] font-semibold text-warning-text';

export interface PiecesInput extends TypedEntry { isCalculated: boolean }

export function PiecesControls({ measurements, typedTexts, isCalculated, onCalculated, onType }: {
  measurements: readonly NumberDraft[];
  typedTexts: Readonly<Record<string, string>>;
  isCalculated: boolean;
  onCalculated: (isCalculated: boolean) => void;
  onType: (key: string, typed: string) => void;
}): ReactElement {
  const mainNumber = measurements.at(0);
  const mainName = mainNumber?.unit.trim() || mainNumber?.label.trim().toLowerCase() || 'sqft';
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label className="flex min-h-9 cursor-pointer items-center gap-2 text-[13px] font-semibold text-ink max-md:min-h-11">
        <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-[var(--c-ink)]" checked={isCalculated} onChange={(event) => onCalculated(event.target.checked)} />
        Calculate from {mainName} (optional)
      </label>
      {isCalculated && (
        <div className="grid grid-cols-2 gap-3">
          {measurements.map(({ key, label, unit, startsText }) => {
            const typed = typedTexts[key] ?? startsText;
            return (
              <Field key={key} label={unit ? `${label || 'No name'}, ${unit}` : label || 'No name'} problem={readTypedNumber(typed).message}>
                {(control) => <input className={INPUT_CLASS} inputMode="decimal" autoComplete="off" value={typed} {...control} onChange={(event) => onType(key, event.target.value)} />}
              </Field>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PiecesTry({ catalog, settings, input }: { catalog: PaintCatalog; settings: FormulaSettings; input: PiecesInput }): ReactElement {
  const { label } = useRenovationCatalog();
  const [pickedCode, setPickedCode] = useState('');
  const [quantityText, setQuantityText] = useState('1');
  const sku = catalog.pieces.find(({ code }) => code === pickedCode) ?? catalog.pieces[0];
  const priceText = catalog.canSeeCosts && sku.priceSen !== null ? `${fmtMoneySen(sku.priceSen)} each` : '';
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Field label="Raw material">
        {(control) => (
          <select className={`${SELECT_CLASS} w-full`} value={sku.code} {...control} onChange={(event) => setPickedCode(event.target.value)}>
            {settings.formula.subCategories.map((subCategory) => (
              <optgroup key={subCategory} label={label(subCategory)}>
                {catalog.pieces.filter((piece) => piece.subCategory === subCategory).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
              </optgroup>
            ))}
          </select>
        )}
      </Field>
      {input.isCalculated ? (
        <div aria-live="polite"><Suggestion settings={settings} canSeeCosts={catalog.canSeeCosts} sku={sku} input={input} /></div>
      ) : (
        <div className="grid grid-cols-2 items-end gap-3">
          <p className="text-[13px] text-ink-secondary">{priceText}</p>
          <Field label="Qty">
            {(control) => <input className={INPUT_CLASS} inputMode="numeric" autoComplete="off" value={quantityText} {...control} onChange={(event) => setQuantityText(event.target.value)} />}
          </Field>
        </div>
      )}
    </div>
  );
}

function Suggestion({ settings, canSeeCosts, sku, input }: {
  settings: FormulaSettings;
  canSeeCosts: boolean;
  sku: PieceSku;
  input: TypedEntry;
}): ReactElement | null {
  const answer = answerPieces(settings, sku, input);
  if (answer.kind === 'none') return null;
  if (answer.kind !== 'pieces') return <p className={answer.kind === 'help' ? HELP_CLASS : WARNING_CLASS}>{answer.message}</p>;
  const { pieceCount, exactAmount } = answer;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-md border border-border-strong px-3 py-2 text-[13px]">
      <strong className="text-ink">{pieceCount} {pieceCount === 1 ? 'piece' : 'pieces'}</strong>
      <strong className="tabular-nums text-ink">{canSeeCosts && sku.priceSen !== null ? fmtMoneySen(pieceCount * sku.priceSen) : ''}</strong>
      <span className={`col-span-2 ${HELP_CLASS}`}>{Math.round(exactAmount * 100) / 100} rounded up, covers {sku.covers} {sku.coversUnit ?? ''} per piece</span>
    </div>
  );
}
