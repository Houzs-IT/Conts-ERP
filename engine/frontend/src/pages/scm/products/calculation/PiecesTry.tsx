import { useState, type ReactElement } from 'react';
import { fmtMoneySen } from '@2990s/shared';
import { solveFormula } from '../../../../vendor/shared/material-formula';
import type { PaintCatalog, PieceSku } from '../../paint/paintLineTypes';
import { Field, HELP_CLASS, INPUT_CLASS, SELECT_CLASS } from './fields';
import { parseTypedAmount } from './typedAmount';

const WARNING_CLASS = 'rounded-md bg-warning-bg px-3 py-2 text-[13px] font-semibold text-warning-text';
const ROUNDING_TOLERANCE = 1e-9;

export function PiecesTry({ catalog }: { catalog: PaintCatalog }): ReactElement {
  const [pickedCode, setPickedCode] = useState('');
  const [typedTexts, setTypedTexts] = useState<Readonly<Record<string, string>>>({});
  const { measurements } = catalog.settings;
  const sku = catalog.pieces.find(({ code }) => code === pickedCode) ?? catalog.pieces[0];
  const textOf = (key: string, startsAt: number | null): string => typedTexts[key] ?? (startsAt === null ? '' : String(startsAt));
  const typed = Object.fromEntries(measurements.map(({ key, startsAt }) => [key, parseTypedAmount(textOf(key, startsAt))]));

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Field label="Raw material">
        {(control) => (
          <select className={`${SELECT_CLASS} w-full`} value={sku.code} {...control} onChange={(event) => setPickedCode(event.target.value)}>
            {catalog.pieces.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </select>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {measurements.map(({ key, label, unit, startsAt }) => (
          <Field key={key} label={unit ? `${label}, ${unit}` : label} problem={typed[key].message}>
            {(control) => <input className={INPUT_CLASS} inputMode="decimal" autoComplete="off" value={textOf(key, startsAt)} {...control} onChange={(event) => setTypedTexts({ ...typedTexts, [key]: event.target.value })} />}
          </Field>
        ))}
      </div>
      <div aria-live="polite">
        <PieceAnswer
          catalog={catalog} sku={sku}
          typed={Object.fromEntries(Object.entries(typed).map(([key, { amount }]) => [key, amount]))}
        />
      </div>
    </div>
  );
}

function PieceAnswer({ catalog, sku, typed }: { catalog: PaintCatalog; sku: PieceSku; typed: Record<string, number | null> }): ReactElement {
  const [mainNumber] = catalog.settings.measurements;
  if (!sku.covers) return <p className={WARNING_CLASS}>This SKU has no cover number yet. Add it in SKU master.</p>;
  if (typed[mainNumber.key] === null && mainNumber.startsAt === null) return <p className={HELP_CLASS}>Type the numbers above to get a suggestion.</p>;
  const result = solveFormula(catalog.settings, typed, sku.covers);
  if (!result.ok) return <p className={WARNING_CLASS}>{result.message}</p>;
  const pieceCount = Math.ceil(result.amount - ROUNDING_TOLERANCE);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-md border border-border-strong px-3 py-2 text-[13px]">
      <strong className="text-ink">{pieceCount} {pieceCount === 1 ? 'piece' : 'pieces'}</strong>
      <strong className="tabular-nums text-ink">{catalog.canSeeCosts && sku.priceSen !== null ? fmtMoneySen(pieceCount * sku.priceSen) : ''}</strong>
      <span className={`col-span-2 ${HELP_CLASS}`}>{Math.round(result.amount * 100) / 100} rounded up, covers {sku.covers} {sku.coversUnit ?? ''} per piece</span>
    </div>
  );
}
