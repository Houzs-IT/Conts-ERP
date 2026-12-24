import { movementWords } from './bank-parse';

export type PrintedMovement = { bookedOn: string; amountSen: number; description: string; reference: string | null };
export type EarlierPrint = PrintedMovement & { where: string };

export const REPEAT_KIND = 'DUPLICATE';

export const repeatNote = (where: string): string =>
  `This movement is already recorded — ${where} on a statement uploaded earlier. Leave it out unless the bank really paid twice.`;

const MIN_WORDS_TO_CONTAIN = 2;

const keyOf = (m: { bookedOn: string; amountSen: number }): string => `${String(m.bookedOn).slice(0, 10)}|${Number(m.amountSen)}`;
const holdsAll = (big: ReadonlySet<string>, small: ReadonlySet<string>): boolean => [...small].every((w) => big.has(w));
const sameWords = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && holdsAll(a, b);

export const samePrint = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (sameWords(a, b)) return true;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  return small.size >= MIN_WORDS_TO_CONTAIN && holdsAll(big, small);
};

export function printMarks(m: { description: string; reference: string | null }): Set<string> {
  const text = `${m.description} ${m.reference ?? ''}`.toUpperCase();
  const marks = new Set<string>();
  for (const t of text.match(/\b\d{9,}\b/g) ?? []) marks.add(t);
  for (const t of text.match(/\b[A-Z0-9]{10,}\b/g) ?? []) if (/\d/.test(t) && /[A-Z]/.test(t)) marks.add(t);
  for (const t of text.match(/\b[A-Z0-9]+(?:-[A-Z0-9]+)+\b/g) ?? []) {
    if (/[A-Z]/.test(t) && t.replace(/\D/g, '').length >= 5) marks.add(t);
  }
  return marks;
}

export function pairRepeats(earlier: readonly EarlierPrint[], incoming: readonly PrintedMovement[]): Array<string | null> {
  type Pooled = { words: Set<string>; marks: Set<string>; where: string; used: boolean };
  const pools = new Map<string, Pooled[]>();
  for (const e of earlier) {
    const k = keyOf(e);
    const pool = pools.get(k) ?? [];
    pool.push({ words: movementWords(e), marks: printMarks(e), where: e.where, used: false });
    pools.set(k, pool);
  }
  const asked = incoming.map((m) => ({ pool: pools.get(keyOf(m)) ?? [], words: movementWords(m), marks: printMarks(m) }));
  const out: Array<string | null> = incoming.map(() => null);
  const take = (i: number, p: Pooled) => { p.used = true; out[i] = p.where; };

  const byWords: Array<(a: ReadonlySet<string>, b: ReadonlySet<string>) => boolean> = [sameWords, samePrint];
  for (const agrees of byWords) {
    asked.forEach((q, i) => {
      if (out[i] != null) return;
      const hit = q.pool.find((p) => !p.used && agrees(p.words, q.words));
      if (hit) take(i, hit);
    });
  }

  const offers: Array<{ i: number; j: number; p: Pooled; shared: number }> = [];
  asked.forEach((q, i) => {
    if (out[i] != null || q.marks.size === 0) return;
    q.pool.forEach((p, j) => {
      if (p.used) return;
      let shared = 0;
      for (const mark of q.marks) if (p.marks.has(mark)) shared += 1;
      if (shared > 0) offers.push({ i, j, p, shared });
    });
  });
  offers.sort((a, b) => b.shared - a.shared || a.i - b.i || a.j - b.j);
  for (const o of offers) if (out[o.i] == null && !o.p.used) take(o.i, o.p);
  return out;
}

export type LineForRepeats = PrintedMovement & { id: number; statementId: number; lineNo: number; state: string; kind: string; where: string };

export const lineForRepeats = (r: Record<string, unknown>, where: string): LineForRepeats => ({
  id: Number(r.id), statementId: Number(r.statement_id), lineNo: Number(r.line_no ?? 0),
  bookedOn: String(r.booked_on ?? '').slice(0, 10), amountSen: Number(r.amount_sen ?? 0),
  description: String(r.description ?? ''), reference: typeof r.reference === 'string' ? r.reference : null,
  state: String(r.state ?? ''), kind: String(r.kind ?? ''), where,
});

/**
 * The upload's rule applied to files already in: every OPEN line that repeats
 * a movement on a statement of the same account uploaded BEFORE its own (a
 * lower id). Statements are taken in upload order; a line found to be a repeat
 * is a copy, so it is never offered to a later file as an earlier print.
 * Returns line id → where the movement was recorded before.
 */
export function repeatsAmong(lines: readonly LineForRepeats[]): Map<number, string> {
  const out = new Map<number, string>();
  const pool: EarlierPrint[] = [];
  const statementIds = [...new Set(lines.map((l) => l.statementId))].sort((a, b) => a - b);
  for (const sid of statementIds) {
    const mine = lines.filter((l) => l.statementId === sid).sort((a, b) => a.lineNo - b.lineNo || a.id - b.id);
    const asked = mine.filter((l) => l.state === 'OPEN' && l.kind !== REPEAT_KIND);
    pairRepeats(pool, asked).forEach((where, i) => { if (where != null) out.set(asked[i]!.id, where); });
    for (const l of mine) if (l.kind !== REPEAT_KIND && !out.has(l.id)) pool.push(l);
  }
  return out;
}
