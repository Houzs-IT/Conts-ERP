export const SKU_COVERS_KEY = 'sku_covers';
export const SKU_COVERS_LABEL = 'SKU covers';
export const COVERAGE_UNITS = ['sqft', 'ft', 'm'] as const;
export const MAX_FORMULA_LENGTH = 300;
export const MAX_WASTE_PERCENT = 100;
export const PAINTING_SUB_CATEGORY = 'PAINTING';

const MAX_SHOWN_DECIMALS = 4;

export type CoverageUnit = (typeof COVERAGE_UNITS)[number];
export type FormulaSign = '+' | '-' | '*' | '/';
export interface PieceCoverage { amount: number; unit: CoverageUnit }
export interface Measurement { key: string; label: string; unit: string; startsAt: number | null }
export interface MaterialFormula { id: string; text: string; subCategories: string[]; materialIds: string[]; wastePercent: number; isDraft?: boolean; measurements?: Measurement[] }
export interface CalculationSettings { measurements: Measurement[]; formulas: MaterialFormula[] }
export interface MaterialCalculation extends CalculationSettings { workSkuId: string }
export interface SavedMaterialCalculation extends CalculationSettings { id: string | null; version: number; workSkuId: string | null; name: string }
export interface FormulaSettings { measurements: Measurement[]; formula: MaterialFormula }
export type TypedNumbers = Readonly<Record<string, number | null>>;
export type FormulaResult = { ok: true; beforeWaste: number; amount: number } | { ok: false; message: string };
type NamedNumber = Pick<Measurement, 'key' | 'label'>;

interface TokenPlace { text: string; start: number; end: number }
export type FormulaToken = TokenPlace & (
  | { kind: 'name'; key: string }
  | { kind: 'number'; amount: number }
  | { kind: 'sign'; sign: FormulaSign }
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'unreadable'; message: string }
);
type FormulaNode =
  | { kind: 'name'; key: string }
  | { kind: 'number'; amount: number }
  | { kind: 'operation'; sign: FormulaSign; left: FormulaNode; right: FormulaNode };

const TYPED_SIGNS: Readonly<Partial<Record<string, FormulaSign>>> = { '+': '+', '-': '-', '−': '-', '*': '*', '×': '*', '/': '/', '÷': '/' };
const SHOWN_SIGNS: Readonly<Record<FormulaSign, string>> = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const NAME_PATTERN = /^\{([^{}]*)\}/;
const NUMBER_PATTERN = /^(\d+(\.\d*)?|\.\d+)/;
const BARE_TEXT_PATTERN = /^[^-+*/(){}−×÷\s][^-+*/(){}−×÷]*/;

class FormulaRefusal extends Error {}
const refuse = (message: string): never => { throw new FormulaRefusal(message); };

function messageOf<T>(read: () => T): { ok: true; value: T } | { ok: false; message: string } {
  try {
    return { ok: true, value: read() };
  } catch (failure) {
    if (failure instanceof FormulaRefusal) return { ok: false, message: failure.message };
    throw failure;
  }
}

const sameName = (left: string, right: string): boolean => left.trim().toLowerCase() === right.trim().toLowerCase();

function findName(name: string, measurements: readonly NamedNumber[]): NamedNumber | undefined {
  if (sameName(name, SKU_COVERS_LABEL)) return { key: SKU_COVERS_KEY, label: SKU_COVERS_LABEL };
  return measurements.find(({ label }) => label.trim() !== '' && sameName(label, name));
}

function readBracedName(rest: string, start: number, measurements: readonly NamedNumber[]): FormulaToken {
  const match = NAME_PATTERN.exec(rest);
  if (!match) return { kind: 'unreadable', text: '{', start, end: start + rest.length, message: 'Close the name with }' };
  const [whole, name] = match;
  const end = start + whole.length;
  const found = findName(name, measurements);
  if (found) return { kind: 'name', key: found.key, text: `{${found.label.trim()}}`, start, end };
  const message = name.trim() ? `${whole} is not one of the inputs. Fix it or take it out.` : 'Put a name inside { }';
  return { kind: 'unreadable', text: whole, start, end, message };
}

function readBareText(rest: string, start: number, measurements: readonly NamedNumber[]): FormulaToken {
  const text = (BARE_TEXT_PATTERN.exec(rest)?.[0] ?? rest[0]).trimEnd();
  const found = findName(text, measurements);
  const message = found ? `Write ${text} as {${found.label.trim()}}` : `"${text}" is not one of the inputs. Fix it or take it out.`;
  return { kind: 'unreadable', text, start, end: start + text.length, message };
}

function readToken(rest: string, start: number, measurements: readonly NamedNumber[]): FormulaToken {
  const [first] = rest;
  const single = { text: first, start, end: start + 1 };
  if (first === '{') return readBracedName(rest, start, measurements);
  if (first === '}') return { ...single, kind: 'unreadable', message: 'There is a } with no { before it.' };
  if (first === '(') return { ...single, kind: 'open' };
  if (first === ')') return { ...single, kind: 'close' };
  const sign = TYPED_SIGNS[first];
  if (sign) return { ...single, kind: 'sign', sign, text: sign };
  const digits = NUMBER_PATTERN.exec(rest)?.[0];
  if (digits) return { kind: 'number', amount: Number(digits), text: digits, start, end: start + digits.length };
  return readBareText(rest, start, measurements);
}

export function readTokens(text: string, measurements: readonly NamedNumber[]): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let position = 0;
  while (position < text.length) {
    const rest = text.slice(position);
    if (/^\s/.test(rest)) {
      position += 1;
      continue;
    }
    const token = readToken(rest, position, measurements);
    tokens.push(token);
    position = token.end;
  }
  return tokens;
}

const joinTokens = (tokens: readonly FormulaToken[], wordOf: (token: FormulaToken) => string): string =>
  tokens.map(wordOf).join(' ').replace(/\( /g, '(').replace(/ \)/g, ')');

export const tidyFormula = (text: string, measurements: readonly NamedNumber[]): string =>
  joinTokens(readTokens(text, measurements), (token) => token.text);

export function renameInFormula(text: string, measurements: readonly NamedNumber[], newNames: Readonly<Record<string, string>>): string {
  return readTokens(text, measurements).reduceRight((renamed, token) => {
    const newName = token.kind === 'name' ? newNames[token.key] : undefined;
    return newName === undefined ? renamed : `${renamed.slice(0, token.start)}{${newName}}${renamed.slice(token.end)}`;
  }, text);
}

function missingBeside(before: FormulaToken | undefined, after: FormulaToken | undefined): never {
  if (!after) return refuse(`Add a name or number after ${before?.text ?? 'this'}`);
  if (after.kind === 'close' && before?.kind === 'open') return refuse('Put something inside the brackets.');
  return refuse(`Add a name or number before ${after.text}`);
}

function parseTokens(tokens: readonly FormulaToken[]): FormulaNode {
  let position = 0;

  const readOne = (): FormulaNode => {
    const token = tokens.at(position);
    if (!token || token.kind === 'sign' || token.kind === 'close' || token.kind === 'unreadable') return missingBeside(tokens[position - 1], token);
    position += 1;
    if (token.kind === 'name') return { kind: 'name', key: token.key };
    if (token.kind === 'number') return { kind: 'number', amount: token.amount };
    const inside = readSum();
    const closing = tokens.at(position);
    if (!closing) return refuse('Close the bracket with )');
    if (closing.kind !== 'close') return refuse(`Add a sign between ${tokens[position - 1].text} and ${closing.text}`);
    position += 1;
    return inside;
  };

  const readChain = (readNext: () => FormulaNode, signs: readonly FormulaSign[]): FormulaNode => {
    let left = readNext();
    for (let token = tokens.at(position); token?.kind === 'sign' && signs.includes(token.sign); token = tokens.at(position)) {
      position += 1;
      left = { kind: 'operation', sign: token.sign, left, right: readNext() };
    }
    return left;
  };

  const readProduct = (): FormulaNode => readChain(readOne, ['*', '/']);
  const readSum = (): FormulaNode => readChain(readProduct, ['+', '-']);

  const whole = readSum();
  const extra = tokens.at(position);
  if (!extra) return whole;
  return refuse(extra.kind === 'close' ? 'There is one ) too many.' : `Add a sign between ${tokens[position - 1].text} and ${extra.text}`);
}

function readFormula(text: string, measurements: readonly NamedNumber[]): FormulaNode {
  if (text.length > MAX_FORMULA_LENGTH) return refuse(`A formula can have up to ${MAX_FORMULA_LENGTH} characters.`);
  const tokens = readTokens(text, measurements);
  if (tokens.length === 0) return refuse('Type the formula.');
  for (const token of tokens) if (token.kind === 'unreadable') return refuse(token.message);
  const node = parseTokens(tokens);
  return tokens.some((token) => token.kind === 'name' && token.key !== SKU_COVERS_KEY) ? node : refuse('Use at least one input.');
}

export function formulaProblem(text: string, measurements: readonly NamedNumber[]): string | null {
  const read = messageOf(() => readFormula(text, measurements));
  return read.ok ? null : read.message;
}

export const usesSkuCovers = (text: string): boolean =>
  readTokens(text, []).some((token) => token.kind === 'name' && token.key === SKU_COVERS_KEY);

export const isDraftCalculation = ({ formulas }: Pick<CalculationSettings, 'formulas'>): boolean => formulas.some(({ isDraft }) => isDraft === true);

export function settingsForFormula(settings: CalculationSettings, formulaId: string | undefined): FormulaSettings {
  const formula = settings.formulas.find(({ id }) => id === formulaId) ?? settings.formulas[0];
  const measurements = formula.measurements ?? settings.measurements;
  const usedKeys = new Set(readTokens(formula.text, measurements).map((token) => (token.kind === 'name' ? token.key : null)));
  return { measurements: measurements.filter(({ key }) => usedKeys.has(key)), formula };
}

export function formulaFinder(formulas: readonly MaterialFormula[]): (materialId: string, subCategory: string) => MaterialFormula | undefined {
  const byMaterial = new Map<string, MaterialFormula>();
  const bySubCategory = new Map<string, MaterialFormula>();
  for (const formula of formulas) {
    for (const materialId of formula.materialIds) if (!byMaterial.has(materialId)) byMaterial.set(materialId, formula);
    for (const code of formula.subCategories) if (!bySubCategory.has(code)) bySubCategory.set(code, formula);
  }
  return (materialId, subCategory) => byMaterial.get(materialId) ?? bySubCategory.get(subCategory);
}

export function repeatedMaterial(formulas: readonly Pick<MaterialFormula, 'materialIds'>[]): string | undefined {
  const earlierIds = new Set<string>();
  return formulas.flatMap(({ materialIds }) => materialIds).find((materialId) => {
    if (earlierIds.has(materialId)) return true;
    earlierIds.add(materialId);
    return false;
  });
}

function amountOf(key: string, measurements: readonly Measurement[], typed: TypedNumbers, skuCovers: number | null): number {
  if (key === SKU_COVERS_KEY) return skuCovers !== null && skuCovers > 0 ? skuCovers : refuse('This SKU has no coverage. In Calculation, add Coverage under 3. Inputs.');
  return typed[key] ?? measurements.find((measurement) => measurement.key === key)?.startsAt ?? 0;
}

function solveNode(node: FormulaNode, readAmount: (key: string) => number, labelOf: (key: string) => string): number {
  if (node.kind === 'number') return node.amount;
  if (node.kind === 'name') return readAmount(node.key);
  const left = solveNode(node.left, readAmount, labelOf);
  const right = solveNode(node.right, readAmount, labelOf);
  switch (node.sign) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    case '/': return right === 0 ? refuse(`${node.right.kind === 'name' ? labelOf(node.right.key) : 'The part after ÷'} cannot be 0.`) : left / right;
  }
}

export function solveFormula(
  { measurements, formula }: FormulaSettings, typed: TypedNumbers, skuCovers: number | null, wastePercent = formula.wastePercent,
): FormulaResult {
  const solved = messageOf(() => {
    const total = solveNode(
      readFormula(formula.text, measurements),
      (key) => amountOf(key, measurements, typed, skuCovers),
      (key) => measurements.find((measurement) => measurement.key === key)?.label ?? SKU_COVERS_LABEL,
    );
    if (!Number.isFinite(total)) return refuse('That amount is too large. Check the numbers.');
    return total > 0 ? total : refuse('The amount works out to 0 or less. Check the numbers.');
  });
  return solved.ok ? { ok: true, beforeWaste: solved.value, amount: solved.value * (1 + wastePercent / 100) } : solved;
}

const shownNumber = (amount: number): string => amount.toLocaleString('en-US', { maximumFractionDigits: MAX_SHOWN_DECIMALS });

function hasOuterSum(tokens: readonly FormulaToken[]): boolean {
  let depth = 0;
  return tokens.some((token) => {
    if (token.kind === 'open') depth += 1;
    if (token.kind === 'close') depth -= 1;
    return depth === 0 && token.kind === 'sign' && (token.sign === '+' || token.sign === '-');
  });
}

export function describeWorking(
  { measurements, formula }: FormulaSettings, typed: TypedNumbers, skuCovers: number | null, wastePercent = formula.wastePercent,
): string {
  const tokens = readTokens(formula.text, measurements);
  const working = joinTokens(tokens, (token) => {
    if (token.kind === 'sign') return SHOWN_SIGNS[token.sign];
    if (token.kind === 'number') return shownNumber(token.amount);
    if (token.kind !== 'name') return token.text;
    if (token.key === SKU_COVERS_KEY) return shownNumber(skuCovers ?? 0);
    return shownNumber(typed[token.key] ?? measurements.find(({ key }) => key === token.key)?.startsAt ?? 0);
  });
  if (!(wastePercent > 0)) return working;
  return `${hasOuterSum(tokens) ? `(${working})` : working} × ${shownNumber(1 + wastePercent / 100)}`;
}
