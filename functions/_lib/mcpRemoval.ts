/**
 * The AI Connector's removal card (owner, 22 Dec 2026: removals are open). Before anything is taken away, the person
 * must SEE the row that would go:
 *
 *   at the proposal   the row is read as the person, through the ERP's own page, and its own fields are stored on the
 *                     proposal. A removal with no read, or whose row the person cannot open, is never proposed at all
 *                     (removalRefusal). Nothing is ever proposed blind.
 *   on the card       "What this takes away" in plain words, whether it can be found again in the ERP afterwards, and
 *                     every field of the row as it is now (removalCard).
 *   at Approve        the row is read again. Gone, or changed since the proposal, and nothing is done (the whole-record
 *                     hash in mcpChange.ts runChange, plus removalGoneRefusal here for the row itself).
 *
 * A removal is never one of a batch and never approved by anyone but the person who proposed it: both already hold for
 * every high-risk action (api/ai-connector/approvals/[id].ts claims the person's own row, one at a time).
 *
 * Pure: unit-tested in src/lib/mcpOpenActions.test.mjs.
 */
import type { RemovalRule } from './mcpOpenActions';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export interface RemovalCard {
  readonly takes: string;
  readonly permanent: boolean;
  readonly part: boolean;
  readonly afterwards: string;
  readonly rows: readonly { readonly field: string; readonly now: unknown; readonly after: unknown }[];
}

export const PERMANENT_LINE = 'Gone for good: once this is approved it cannot be found again in the ERP.';
export const KEPT_LINE = 'Kept: the record itself stays in the ERP and can be found again.';
export const PART_LINE = 'The record itself stays in the ERP. Only what is named above is taken away.';
export const PART_PERMANENT_LINE = 'The record itself stays in the ERP, but what is named above cannot be found again.';
export const REMOVED = '(removed)';
export const STAYS = '(stays)';

export function removalFields(before: Obj): { field: string; now: unknown }[] {
  return Object.entries(before)
    .filter(([, v]) => v === null || typeof v !== 'object')
    .map(([field, now]) => ({ field, now }));
}

export function removalRefusal(x: { removal?: RemovalRule; read?: string | null; path: string }, before: unknown): string | null {
  if (!x.removal) return null;
  if (!x.read) {
    return 'Not available through the AI Connector: no page shows which row this would take away, so it cannot be read and shown to you before it is approved. Do it in the ERP.';
  }
  if (!isObj(before)) {
    return 'Not proposed: the row this would take away could not be read, so it cannot be shown to you before it is approved. Do it in the ERP.';
  }
  if (!removalFields(before).length) {
    return 'Not proposed: the row this would take away was read but has no field to show, so you could not see what goes. Do it in the ERP.';
  }
  return null;
}


const show = (v: unknown) => (v === undefined ? '(not shown)' : v === null || v === '' ? '(empty)' : typeof v === 'string' ? v : JSON.stringify(v));

export function removalSetCard(removal: RemovalRule, goes: readonly Record<string, unknown>[]): RemovalCard {
  const rows = goes.map(r => ({
    field: String(r[removal.set!.key] ?? '(no ' + removal.set!.key + ')'),
    now: removalFields(r).filter(f => f.field !== removal.set!.key).map(f => `${f.field}: ${show(f.now)}`).join(', ') || '(no other field)',
    after: REMOVED,
  }));
  const none = rows.length === 0;
  return {
    takes: none ? `nothing: every row of ${removal.set!.label} is in the list that would be sent` : `${rows.length} row${rows.length === 1 ? '' : 's'} of ${removal.set!.label}, named one by one below`,
    permanent: removal.permanent,
    part: true,
    afterwards: none
      ? `Nothing is taken away from ${removal.set!.label}: the list that would be sent holds every row it has now.`
      : [
        `These ${rows.length} row${rows.length === 1 ? '' : 's'} of ${removal.set!.label} are not in the list that would be sent, so they go.`,
        removal.permanent ? 'They cannot be found again in the ERP.' : 'They can be found again in the ERP.',
        removal.set!.scopeNote ? `Not touched: ${removal.set!.scopeNote}` : '',
      ].filter(Boolean).join(' '),
    rows,
  };
}

export function removalCard(removal: RemovalRule | undefined, before: unknown, body?: unknown): RemovalCard | null {
  if (!removal) return null;
  const part = !!removal.part;
  const sent = isObj(body) ? body : {};
  const rows = (isObj(before) ? removalFields(before) : []).map(r => ({
    field: r.field, now: r.now, after: r.field in sent ? show(sent[r.field]) : part ? STAYS : REMOVED,
  }));
  const extra = Object.keys(sent).filter(k => !rows.some(r => r.field === k)).map(k => ({ field: k, now: '(not on this record)', after: show(sent[k]) }));
  return {
    takes: removal.takes,
    permanent: removal.permanent,
    part,
    afterwards: part ? (removal.permanent ? PART_PERMANENT_LINE : PART_LINE) : removal.permanent ? PERMANENT_LINE : KEPT_LINE,
    rows: [...rows, ...extra],
  };
}

export function removalSummaryLines(card: RemovalCard, label: string): string[] {
  return [
    `This takes away: ${card.takes} (${label}).`,
    card.afterwards,
    ...card.rows.map(r => `${r.field}: ${show(r.now)} -> ${show(r.after)}`),
  ];
}

/** Null when the row is still there to be removed at Approve; else why nothing was done. */
export function removalGoneRefusal(removal: RemovalRule | undefined, now: unknown): string | null {
  if (!removal) return null;
  if (!isObj(now) || !removalFields(now).length) {
    return 'Not done: the row this would take away is gone, or no longer visible to you, since this was proposed. Nothing was changed.';
  }
  return null;
}
