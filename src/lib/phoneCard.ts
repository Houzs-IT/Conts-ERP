/** Which of a row's columns stand on its phone card, and which wait behind "Show all details". */
export const PHONE_FACTS = 4;

export interface CardColumn<C> {
  column: C;
  type: string;
  role: 'title' | 'right' | 'badge' | 'meta' | 'hide' | 'action';
  /** The page chose the role itself. */
  explicit: boolean;
  exported: boolean;
  /** The row has something in this column. */
  filled: boolean;
}

export const hasValue = (v: unknown): boolean => v !== null && v !== undefined && v !== '';

const isDate = (type: string) => type === 'date' || type === 'datetime';

export function phoneCardFacts<C>(cols: CardColumn<C>[]): { title?: C; right?: C; badge?: C; meta: C[]; rest: C[] } {
  const title = cols.find(c => c.role === 'title');
  const right = cols.find(c => c.role === 'right' && c.filled)
    ?? cols.find(c => c.role === 'meta' && c.type === 'money' && !c.explicit && c.filled);
  const badge = cols.find(c => c.role === 'badge' && c.filled);
  const taken = [title, right, badge].filter(Boolean).length;
  const open = cols.filter(c => c.role === 'meta' && c !== right && c.exported && c.filled);
  const meta = [...open.filter(c => isDate(c.type)), ...open.filter(c => !isDate(c.type))].slice(0, PHONE_FACTS - taken);
  const shown = new Set<CardColumn<C>>([...meta, ...[title, right, badge].filter((c): c is CardColumn<C> => !!c)]);
  const rest = cols.filter(c => !shown.has(c) && c.role !== 'action' && c.exported && c.filled);
  return {
    title: title?.column, right: right?.column, badge: badge?.column,
    // Back in the table's own order, so the line reads as the header does.
    meta: cols.filter(c => meta.includes(c)).map(c => c.column),
    rest: rest.map(c => c.column),
  };
}
