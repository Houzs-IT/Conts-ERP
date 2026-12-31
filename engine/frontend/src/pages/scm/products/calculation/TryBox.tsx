import { memo, useMemo, useState, type ReactElement } from 'react';
import { fmtMoneySen } from '@2990s/shared';
import { describeWorking, settingsForFormula, type FormulaSettings, type TypedNumbers } from '../../../../vendor/shared/material-formula';
import type { MaterialChoice } from '../../../../vendor/scm/lib/material-calculation-queries';
import { litreText } from '../../paint/paintText';
import { namedNumbers, readTypedNumber, settingsToTry, type FormulaDraft, type NumberDraft, type SelectionDraft } from './calculationDraft';
import styles from './CalculationTab.module.css';
import { ErrorText, Field, HELP_CLASS, INPUT_CLASS, SELECT_CLASS } from './fields';
import { answerPieces } from './pieceAnswer';
import { useCheapestTins, useTryCatalog } from './useTryCatalog';

const FIRST_EXAMPLE = '540';
const OTHER_EXAMPLE = '40';

function pickUsedNumbers({ measurements }: SelectionDraft, formula: FormulaDraft): NumberDraft[] {
  const named = namedNumbers(measurements).map((number) => ({ ...number, unit: '', startsAt: null }));
  const used = settingsForFormula({ measurements: named, formulas: [{ ...formula, wastePercent: 0 }] }, formula.id).measurements;
  return measurements.filter(({ key }) => used.some((number) => number.key === key));
}

const SkuOptions = memo(({ choices }: { choices: readonly MaterialChoice[] }): ReactElement => (
  <>{choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</>
));
SkuOptions.displayName = 'SkuOptions';

export function TryBox({ draft, formula, materials, triedTexts, onTry }: {
  draft: SelectionDraft;
  formula: FormulaDraft;
  materials: readonly MaterialChoice[];
  triedTexts: Readonly<Record<string, string>>;
  onTry: (key: string, typed: string) => void;
}): ReactElement {
  const [pickedId, setPickedId] = useState('');
  const { materialIds } = formula;
  const choices = useMemo(() => {
    const tickedIds = new Set(materialIds);
    return materials.filter(({ id }) => tickedIds.has(id));
  }, [materials, materialIds]);
  const material = choices.find(({ id }) => id === pickedId) ?? choices.find(({ covers }) => covers !== null) ?? choices.at(0);
  const readings = pickUsedNumbers(draft, formula).map((number) => {
    const example = number.key === draft.measurements.at(0)?.key ? FIRST_EXAMPLE : OTHER_EXAMPLE;
    const typed = triedTexts[number.key] ?? (number.startsText || example);
    return { ...number, typed, ...readTypedNumber(typed) };
  });
  const settings = settingsToTry(draft, formula, material?.id);
  const numbers = Object.fromEntries(readings.map(({ key, amount, startsText }) => [key, amount ?? readTypedNumber(startsText).amount ?? 0]));
  const isReady = settings !== null && material !== undefined && readings.every(({ message }) => message === '');

  return (
    <div role="group" aria-label="Try it" className="mt-1 flex min-w-0 flex-col gap-3 rounded-xl border border-border p-3.5">
      <h4 className="text-[13px] font-bold text-ink">Try it</h4>
      <div className={styles.tryFields}>
        <Field label="SKU">
          {(control) => (
            <select className={`${SELECT_CLASS} w-full`} value={material?.id ?? ''} disabled={!material} {...control} onChange={(event) => setPickedId(event.target.value)}>
              {material ? <SkuOptions choices={choices} /> : <option value="">No SKU yet</option>}
            </select>
          )}
        </Field>
        {readings.map(({ key, label, unit, typed, message }) => (
          <Field key={key} label={unit.trim() ? `${label}, ${unit}` : label} problem={message}>
            {(control) => <input className={INPUT_CLASS} inputMode="decimal" autoComplete="off" value={typed} {...control} onChange={(event) => onTry(key, event.target.value)} />}
          </Field>
        ))}
      </div>
      <div aria-live="polite" className="flex min-h-6 flex-col gap-1">
        {isReady
          ? <TryAnswer settings={settingsForFormula(settings, undefined)} material={material} numbers={numbers} />
          : <p className={HELP_CLASS}>{material ? 'The answer shows here once the formula is complete.' : 'Pick a SKU in step 2 first.'}</p>}
      </div>
    </div>
  );
}

interface AnswerProps { settings: FormulaSettings; material: MaterialChoice; numbers: TypedNumbers }

const TryAnswer = (answer: AnswerProps): ReactElement => (answer.material.isPaint ? <PaintAnswer {...answer} /> : <PieceAnswerText {...answer} />);

function Working({ settings, material, numbers, result }: AnswerProps & { result: string }): ReactElement {
  return (
    <p className="break-words text-[15px] tabular-nums text-ink">
      {describeWorking(settings, numbers, material.covers)} = <strong className="whitespace-nowrap">{result}</strong>
    </p>
  );
}

function PaintAnswer(answer: AnswerProps): ReactElement {
  const { settings, material, numbers } = answer;
  const tins = useCheapestTins(settings, material, numbers);
  if (tins.litres === null) return <ErrorText>{tins.message}</ErrorText>;
  return (
    <>
      <Working {...answer} result={`${litreText(tins.litres)} L`} />
      <p className="text-[13px] text-ink-secondary">{tins.tinText ? <>Cheapest tins: <strong className="text-ink">{tins.tinText}</strong></> : tins.message}</p>
    </>
  );
}

function PieceAnswerText(answer: AnswerProps): ReactElement | null {
  const { settings, material, numbers } = answer;
  const { catalog } = useTryCatalog({ measurements: settings.measurements, formulas: [settings.formula] });
  const counted = answerPieces(settings, material, { numbers, hasRefused: false });
  if (counted.kind === 'none') return null;
  if (counted.kind === 'warning') return <ErrorText>{counted.message}</ErrorText>;
  const priceSen = catalog?.canSeeCosts ? catalog.pieces.at(0)?.priceSen ?? null : null;
  const pieceText = `${counted.pieceCount} ${counted.pieceCount === 1 ? 'piece' : 'pieces'}`;
  return (
    <>
      <Working {...answer} result={litreText(counted.exactAmount)} />
      <p className="text-[13px] text-ink-secondary">Rounded up: <strong className="text-ink">{pieceText}{priceSen === null ? '' : `, ${fmtMoneySen(counted.pieceCount * priceSen)}`}</strong></p>
    </>
  );
}
