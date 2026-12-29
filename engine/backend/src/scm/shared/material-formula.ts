const FLOAT_TOLERANCE = 1e-9;
const FORMULA_MAX_LENGTH = 300;
const TOKEN_PATTERN = /\s*(?:\{([^{}]*)\}|([\d.]+)|(roundup\b|[-+*/×()])|(\S))/iy;
const NUMBER_PATTERN = /^(\d+(\.\d*)?|\.\d+)$/;

export const SKU_COVERS_KEY = 'sku_covers';
export const SKU_COVERS_LABEL = 'SKU covers';
export const COVERAGE_UNITS = ['sqft', 'ft', 'm'] as const;

export type CoverageUnit = (typeof COVERAGE_UNITS)[number];
export interface PieceCoverage { amount: number; unit: CoverageUnit }
export interface Measurement { key: string; label: string; unit: string; startsAt: number | null }
export interface MeasurementTotal { key: string; label: string; unit: string; formula: string }
export interface MaterialFormula { id: string; name: string; skuCodes: string[]; basedOn: string; formula: string; rounding: 'up' | 'none' }
export type TypedMeasurements = Readonly<Record<string, number | null>>;
export interface MeasuredAmount { label: string; unit: string; amount: number | null; error: string | null }
export type MaterialQuantity = { ok: true; quantity: number } | { ok: false; message: string };

type Operator = '+' | '-' | '*' | '/';
type Token = { type: 'key'; key: string; text: string } | { type: 'number'; amount: number; text: string } | { type: 'symbol'; text: string };
type Expression =
  | { type: 'key'; key: string }
  | { type: 'number'; amount: number }
  | { type: 'negate' | 'roundup'; operand: Expression }
  | { type: 'binary'; operator: Operator; left: Expression; right: Expression };
type Scope = ReadonlyMap<string, MeasuredAmount>;

class CalculationError extends Error {}

const fail = (message: string): never => { throw new CalculationError(message); };

function readToken(match: RegExpExecArray): Token {
  const [whole, key, numberText, symbol, stray] = match as unknown as [string, ...Array<string | undefined>];
  const text = whole.trim();
  if (key !== undefined) return { type: 'key', key, text };
  if (numberText !== undefined) {
    if (!NUMBER_PATTERN.test(numberText)) return fail(`"${numberText}" is not a number.`);
    return { type: 'number', amount: Number(numberText), text };
  }
  if (symbol !== undefined) return { type: 'symbol', text: text === '×' ? '*' : text.toLowerCase() };
  if (stray === '{') return fail('Missing a closing curly bracket }.');
  return fail(`"${stray ?? text}" is not allowed. Use numbers, the measurement names, + - × /, brackets and roundup( ).`);
}

function tokenize(formula: string): Token[] {
  const trimmed = formula.trimEnd();
  const tokens: Token[] = [];
  TOKEN_PATTERN.lastIndex = 0;
  while (TOKEN_PATTERN.lastIndex < trimmed.length) {
    const match = TOKEN_PATTERN.exec(trimmed);
    if (!match) break;
    tokens.push(readToken(match));
  }
  return tokens;
}

function parseFormula(formula: string, allowedKeys: readonly string[]): Expression {
  if (formula.trim() === '') return fail('Type a formula.');
  if (formula.length > FORMULA_MAX_LENGTH) return fail(`A formula can have up to ${FORMULA_MAX_LENGTH} characters.`);
  const tokens = tokenize(formula);
  let position = 0;

  const takeSymbol = (...symbols: string[]): string | null => {
    const token = tokens.at(position);
    if (token?.type !== 'symbol' || !symbols.includes(token.text)) return null;
    position += 1;
    return token.text;
  };
  const failAtMissingOperator = (token: Token): never => fail(`Put + - × or / before "${token.text}".`);

  function parseBracket(): Expression {
    const inner = parseSum();
    if (takeSymbol(')')) return inner;
    const next = tokens.at(position);
    return next ? failAtMissingOperator(next) : fail('Missing a closing bracket ).');
  }

  function parseOperand(): Expression {
    if (takeSymbol('-')) return { type: 'negate', operand: parseOperand() };
    if (takeSymbol('roundup')) {
      if (!takeSymbol('(')) return fail('Put a bracket after roundup, like roundup(10 / 4).');
      return { type: 'roundup', operand: parseBracket() };
    }
    if (takeSymbol('(')) return parseBracket();
    const token = tokens.at(position);
    if (!token) return fail('The formula ends too early. Add a number or a name at the end.');
    if (token.type === 'symbol') return fail(`Put a number or a name before "${token.text}".`);
    position += 1;
    if (token.type === 'key' && !allowedKeys.includes(token.key)) return fail(`"${token.key}" is not one of the measurements for this work.`);
    return token;
  }

  function parseChain(parsePart: () => Expression, operators: readonly Operator[]): Expression {
    let expression = parsePart();
    for (;;) {
      const symbol = takeSymbol(...operators);
      const operator = operators.find((candidate) => candidate === symbol);
      if (!operator) return expression;
      expression = { type: 'binary', operator, left: expression, right: parsePart() };
    }
  }

  const parseProduct = (): Expression => parseChain(parseOperand, ['*', '/']);
  function parseSum(): Expression { return parseChain(parseProduct, ['+', '-']); }

  const expression = parseSum();
  const leftover = tokens.at(position);
  if (leftover) return leftover.text === ')' ? fail('There is a ) without a matching (.') : failAtMissingOperator(leftover);
  return expression;
}

const lowerFirstLetter = (label: string): string => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);
const roundUp = (amount: number): number => Math.ceil(amount - FLOAT_TOLERANCE) || 0;

function evaluate(expression: Expression, scope: Scope): number {
  switch (expression.type) {
    case 'number': return expression.amount;
    case 'negate': return -evaluate(expression.operand, scope);
    case 'roundup': return roundUp(evaluate(expression.operand, scope));
    case 'key': {
      const measured = scope.get(expression.key);
      return measured?.amount ?? fail(measured?.error ?? `"${expression.key}" is not one of the measurements for this work.`);
    }
    case 'binary': {
      const left = evaluate(expression.left, scope);
      const right = evaluate(expression.right, scope);
      if (expression.operator === '+') return left + right;
      if (expression.operator === '-') return left - right;
      if (expression.operator === '*') return left * right;
      if (right !== 0) return left / right;
      const label = expression.right.type === 'key' ? scope.get(expression.right.key)?.label : undefined;
      return fail(label ? `Cannot divide by zero. Check the ${lowerFirstLetter(label)}.` : 'Cannot divide by zero.');
    }
  }
}

function solve(formula: string, scope: Scope, label: string): number {
  const amount = evaluate(parseFormula(formula, [...scope.keys()]), scope);
  if (!Number.isFinite(amount)) return fail(`${label} is too large to work out.`);
  if (amount < -FLOAT_TOLERANCE) return fail(`${label} works out below zero. Check the numbers.`);
  return Math.max(amount, 0);
}

function messageOf(failure: unknown): string {
  if (failure instanceof CalculationError) return failure.message;
  throw failure;
}

export function formulaProblem(formula: string, allowedKeys: readonly string[]): string | null {
  try {
    parseFormula(formula, allowedKeys);
    return null;
  } catch (failure) {
    return messageOf(failure);
  }
}

function measuredAmountOf({ key, label, unit, startsAt }: Measurement, typed: TypedMeasurements): MeasuredAmount {
  const amount = Object.hasOwn(typed, key) ? typed[key] : startsAt;
  if (amount === null) return { label, unit, amount: null, error: `Type the ${lowerFirstLetter(label)}.` };
  if (!Number.isFinite(amount) || amount < 0) return { label, unit, amount: null, error: `${label} must be a number from 0 up.` };
  return { label, unit, amount, error: null };
}

export function measureWork(measurements: readonly Measurement[], totals: readonly MeasurementTotal[], typed: TypedMeasurements): Map<string, MeasuredAmount> {
  const scope = new Map(measurements.map((measurement) => [measurement.key, measuredAmountOf(measurement, typed)]));
  for (const { key, label, unit, formula } of totals) {
    try {
      scope.set(key, { label, unit, amount: solve(formula, scope, label), error: null });
    } catch (failure) {
      scope.set(key, { label, unit, amount: null, error: messageOf(failure) });
    }
  }
  return scope;
}

const comparableUnit = (unit: string): string => unit.replace(/\s+/g, '').toLowerCase();

function skuCoversAmount(coverage: PieceCoverage | null, basisUnit: string): MeasuredAmount {
  const covers = { label: SKU_COVERS_LABEL, unit: coverage?.unit ?? '', amount: null };
  if (!coverage) return { ...covers, error: 'Type how much one piece covers on this SKU.' };
  if (basisUnit.trim() && comparableUnit(basisUnit) !== coverage.unit) return { ...covers, error: `SKU is in ${coverage.unit}, this formula is in ${basisUnit.trim()}.` };
  return { ...covers, amount: coverage.amount, error: null };
}

export function materialQuantity(
  { basedOn, formula, rounding }: MaterialFormula, measured: Scope, ownAmount: number | null, coverage: PieceCoverage | null,
): MaterialQuantity {
  const basis = measured.get(basedOn);
  const scope = new Map(measured).set(SKU_COVERS_KEY, skuCoversAmount(coverage, basis?.unit ?? ''));
  if (basis && ownAmount !== null) scope.set(basedOn, { ...basis, amount: ownAmount, error: null });
  try {
    const amount = solve(formula, scope, 'The quantity');
    const quantity = rounding === 'up' ? roundUp(amount) : Math.round(amount * 1000) / 1000;
    if (quantity === 0) return { ok: false, message: 'The quantity works out to 0. Check the measurements.' };
    return { ok: true, quantity };
  } catch (failure) {
    return { ok: false, message: messageOf(failure) };
  }
}
