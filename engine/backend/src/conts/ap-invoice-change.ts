// Conts only (not part of Houzs's code): what a supplier's revised quotation or invoice does to the AP invoice already
// booked (finance, 31 Dec 2026; request-revisions.ts). The bill's own entry stands; only the difference is booked, dated
// the day finance accepts it, as `<bill number>-C1`, `-C2` ... under the same source (API), so a month already reported
// stays as it was. The arithmetic only: nothing here reads or writes.
const CHANGE = /-C\d+$/;
/** The AP invoice an API entry belongs to: `HCAPI-2611-018-C1` is a change on `HCAPI-2611-018`. */
export const billOfEntry = (docNo: string): string => docNo.replace(CHANGE, '');
export const isChangeEntry = (docNo: string): boolean => CHANGE.test(docNo);
/** The number of the next change, after those ever booked on the bill (a reversed one keeps its number). */
export const nextChangeNo = (billNo: string, booked: readonly string[]): string => {
  const used = booked.filter((d) => isChangeEntry(d) && billOfEntry(d) === billNo).map((d) => Number(d.slice(billNo.length + 2)));
  return `${billNo}-C${Math.max(0, ...used) + 1}`;
};

/** A line of the paper as finance checked it: what it was, what it is now, and the account its difference goes to. */
export type PaperLine = { description: string; oldSen: number; newSen: number; accountCode: string; projectId?: number | null };
/** A line of the bill, with everything it carries kept. */
export type BookedLine = {
  description: string | null; debit_account_code: string; amount_sen: number; department: string | null; project_id: number | null;
  sub_department_id: string | null; unit_id: string | null; source_request_line_id: string | null; item_group?: string | null;
};
export type Difference = { accountCode: string; sen: number; words: string; projectId: number | null };

/** The difference on each account and project, the lines that make it named. */
export function differences(lines: readonly PaperLine[], projectId: number | null): Difference[] {
  const by = new Map<string, Difference & { names: string[] }>();
  for (const l of lines) {
    const sen = l.newSen - l.oldSen;
    if (sen === 0) continue;
    const project = l.projectId === undefined ? projectId : l.projectId;
    const k = `${l.accountCode}|${project ?? ''}`;
    const d = by.get(k) ?? { accountCode: l.accountCode, sen: 0, words: '', projectId: project, names: [] };
    d.sen += sen;
    if (l.description.trim()) d.names.push(l.description.trim());
    by.set(k, d);
  }
  return [...by.values()].filter((d) => d.sen !== 0).map(({ names, ...d }) => ({ ...d, words: [...new Set(names)].join(', ').slice(0, 280) }));
}

export type Change =
  | { ok: false; message: string }
  | {
    ok: true;
    /** The bill's lines after the change, and its total: never below what was paid on it. */
    lines: BookedLine[]; totalSen: number;
    /** What the change adds to (or takes off) each kind of line: the ledger entry. */
    entry: BookedLine[];
    /** Paid beyond the new total: given back by a supplier credit note, on these accounts. */
    credit: Array<{ accountCode: string; sen: number; words: string }>;
    creditSen: number;
  };

/** The bill changed from its total to `newTotalSen` by these differences. More on an account is a line of its own; less
 *  comes off the lines booked on that account (the same project's first), never below nothing. */
export function changeBill(bill: { lines: readonly BookedLine[]; paidSen: number }, diffs: readonly Difference[], newTotalSen: number): Change {
  const was = bill.lines.reduce((n, l) => n + Number(l.amount_sen), 0);
  const moved = diffs.reduce((n, d) => n + d.sen, 0);
  if (was + moved !== newTotalSen) return { ok: false, message: 'The lines do not add up to the new total.' };
  let over = Math.max(0, bill.paidSen - newTotalSen);
  const creditSen = over;
  const lines = bill.lines.map((l) => ({ ...l, amount_sen: Number(l.amount_sen) }));
  const entry: BookedLine[] = [];
  const credit: Array<{ accountCode: string; sen: number; words: string }> = [];
  const added: BookedLine[] = [];
  for (const d of diffs) {
    if (d.sen > 0) {
      const like = beside(bill.lines, d);
      const line: BookedLine = { ...like, description: d.words || 'Revised', debit_account_code: d.accountCode, amount_sen: d.sen, project_id: d.projectId, source_request_line_id: null };
      added.push(line);
      entry.push(line);
      continue;
    }
    let off = -d.sen;
    const booked = lines.filter((l) => l.debit_account_code === d.accountCode);
    const have = booked.reduce((n, l) => n + l.amount_sen, 0);
    if (have < off) return { ok: false, message: short(d.accountCode, off, have) };
    const give = Math.min(over, off);
    if (give > 0) { credit.push({ accountCode: d.accountCode, sen: give, words: d.words }); over -= give; off -= give; }
    if (off === 0) continue;
    const mine = booked.filter((l) => l.project_id === d.projectId), rest = booked.filter((l) => l.project_id !== d.projectId);
    const first = Math.min(off, mine.reduce((n, l) => n + l.amount_sen, 0));
    for (const [group, sen] of [[mine, first], [rest, off - first]] as const) {
      for (const { line, take } of cut(group, sen)) {
        line.amount_sen -= take;
        entry.push({ ...line, description: d.words || line.description, amount_sen: -take });
      }
    }
  }
  if (over > 0) return { ok: false, message: 'More was paid than the new total, and no line takes it off. Check the accounts on the lines that went down.' };
  const left = [...lines.filter((l) => l.amount_sen > 0), ...added];
  return { ok: true, lines: left, totalSen: left.reduce((n, l) => n + l.amount_sen, 0), entry, credit, creditSen };
}

/** `sen` taken off these lines by their size, in whole sen, no line below nothing. */
function cut(lines: readonly BookedLine[], sen: number): Array<{ line: BookedLine; take: number }> {
  const all = lines.reduce((n, l) => n + l.amount_sen, 0);
  if (sen <= 0 || all <= 0) return [];
  const cuts = lines.map((line) => ({ line, take: Math.floor((line.amount_sen * sen) / all) }));
  let left = sen - cuts.reduce((n, c) => n + c.take, 0);
  for (const c of cuts) { const more = Math.min(left, c.line.amount_sen - c.take); c.take += more; left -= more; }
  return cuts.filter((c) => c.take > 0);
}

const money = (sen: number): string => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const short = (account: string, off: number, have: number): string =>
  `${money(off)} comes off account ${account}, but this bill has only ${money(have)} there. Choose the account that item was booked on.`;

/** The booked line a new one takes its department, team and unit from: the same account and project, else the same
 *  project, else the biggest. A unit only where every line is for that unit. */
function beside(lines: readonly BookedLine[], d: Difference): BookedLine {
  const biggest = (of: readonly BookedLine[]): BookedLine | undefined => [...of].sort((a, b) => Number(b.amount_sen) - Number(a.amount_sen))[0];
  const project = lines.filter((l) => l.project_id === d.projectId);
  const like = biggest(project.filter((l) => l.debit_account_code === d.accountCode)) ?? biggest(project) ?? biggest(lines)!;
  const units = new Set(lines.map((l) => l.unit_id));
  return { ...like, unit_id: units.size === 1 ? like.unit_id : null };
}

/** An unpaid deposit after the total changed: the percentage its note says, else the same share of the new total. */
export const depositShare = (q: { note: string | null; amountSen: number }, oldTotalSen: number): number => {
  const pct = /^\s*Deposit ([\d.]+)% of RM/i.exec(q.note ?? '')?.[1];
  return pct ? Number(pct) / 100 : oldTotalSen > 0 ? q.amountSen / oldTotalSen : 1;
};
export const depositOf = (q: { note: string | null; amountSen: number }, oldTotalSen: number, newTotalSen: number): number =>
  Math.max(1, Math.min(newTotalSen, Math.round(newTotalSen * depositShare(q, oldTotalSen))));
/** The deposit's note with the new total in it ("Deposit 50% of RM 10,000.00" -> "... RM 12,000.00"). */
export const noteWithTotal = (note: string | null, totalSen: number): string | null =>
  note?.replace(/^(\s*Deposit (?:[\d.]+% )?of )RM\s?[\d,]+(?:\.\d{1,2})?/i, (_all, head: string) => `${head}${money(totalSen)}`) ?? null;

/** What was read on a paper: its lines, matched by their words with the lines of the paper before it. */
export type ReadLine = { description: string; amountSen: number };
const words = (s: string): string => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
export function compareLines(old: readonly ReadLine[], now: readonly ReadLine[]): Array<{ description: string; oldSen: number; newSen: number }> {
  const left = [...now];
  const rows = old.map((o) => {
    /* The same words at the same price first, so two lines alike do not cross. */
    const same = left.filter((n) => words(n.description) === words(o.description));
    const hit = same.find((n) => n.amountSen === o.amountSen) ?? same.at(0);
    if (hit) left.splice(left.indexOf(hit), 1);
    return { description: o.description, oldSen: o.amountSen, newSen: hit?.amountSen ?? 0 };
  });
  return [...rows, ...left.map((n) => ({ description: n.description, oldSen: 0, newSen: n.amountSen }))];
}
