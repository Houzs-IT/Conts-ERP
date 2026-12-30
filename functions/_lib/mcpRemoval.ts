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
import { fieldLabel, valueWords } from './mcpWords';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** What a removal's card holds: the words, whether it is permanent, and the row as it is now, field by field. */
export interface RemovalCard {
  readonly takes: string;
  readonly permanent: boolean;
  /** The record shown stays and only what `takes` names goes (clearing a clock-out, one price of a service, the way
   *  a bill is split). Then the row's fields are marked as staying, never as removed (second recheck, 23 Dec 2026:
   *  the card said a whole day's attendance was gone for good where the handler only cleared the clock-out). */
  readonly part: boolean;
  /** One line, for the card: what is left afterwards. */
  readonly afterwards: string;
  /** The row as it is now, and what each field becomes: removed, staying, or the value this action sends. */
  readonly rows: readonly { readonly field: string; readonly now: unknown; readonly after: unknown }[];
  /** A whole-set replace: its rows are already in words, one per row that goes. */
  readonly set?: true;
  /** A whole-set replace: what the same write saves, beside what it takes away. */
  readonly saves?: readonly { readonly field: string; readonly now: unknown; readonly after: unknown }[];
}

export const PERMANENT_LINE = 'Gone for good: once this is approved it cannot be found again in the ERP.';
export const KEPT_LINE = 'Kept: the record itself stays in the ERP and can be found again.';
export const PART_LINE = 'The record itself stays in the ERP. Only what is named above is taken away.';
export const PART_PERMANENT_LINE = 'The record itself stays in the ERP, but what is named above cannot be found again.';
export const REMOVED = '(removed)';
export const STAYS = '(stays)';

/** A row's own fields (nothing nested): what the card shows as "now". */
export function removalFields(before: Obj): { field: string; now: unknown }[] {
  return Object.entries(before)
    .filter(([, v]) => v === null || typeof v !== 'object')
    .map(([field, now]) => ({ field, now }));
}

/** What helps a person recognise a row, in the order it is read: its number, names, dates, amounts, status. */
const KINDS: readonly RegExp[] = [
  /^(number|code|reference)$|(No|Number|Code|Ref|Reference)$|_(no|number|code|ref)$/,
  /name$|title$|^label$/i,
  /date|^check_?(in|out)$|(On|At)$|_(on|at)$|^(from|to|day)$/i,
  /amount|total|price|value|fee|cost|balance|salary|sen$/i,
  /(state|status)$|^is_?active$/i,
];
const NOT_NAMED = /^(created|updated)|^id$|Id$|_id$/;
const empty = (v: unknown) => v === null || v === undefined || v === '';

/** The row's fields a person reads: empty ones left out, none twice. A row with none of those kinds is shown whole
 *  (ids and the system's own stamps aside), so there is always something to recognise it by. */
export function readableFields(before: Obj): { field: string; now: unknown }[] {
  const all = removalFields(before).filter(f => !empty(f.now) && !NOT_NAMED.test(f.field));
  const kind = (field: string) => KINDS.findIndex(re => re.test(field));
  const known = all.filter(f => kind(f.field) >= 0).sort((a, b) => kind(a.field) - kind(b.field));
  const seen = new Set<string>();
  return (known.length ? known : all).filter(f => {
    const key = `${fieldLabel(f.field)}: ${valueWords(f.field, f.now)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Null when a removal may be proposed; else why not. It needs a read, and that read must have found the row with at
 *  least one field to show. */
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


/**
 * The card for a removal, from the row read before and the body this action sends. Null when the entry is not a
 * removal. A field the body sets shows that value, not "(removed)": the reason written on an attendance record, the
 * guest that is kept. A field the body does not set is removed, or stays where only part of the record goes.
 */

/**
 * The card for a whole-set replace: the rows of the read that the sent list leaves out are the ones that go, each
 * named with its own fields. `goes` is computed by the caller, which is the only place that has both lists.
 */
export function removalSetCard(removal: RemovalRule, goes: readonly Record<string, unknown>[], saves: RemovalCard['saves'] = []): RemovalCard {
  const rows = goes.map(r => ({
    field: String(r[removal.set!.key] ?? '(no ' + removal.set!.key + ')'),
    now: removalFields(r).filter(f => f.field !== removal.set!.key).map(f => `${fieldLabel(f.field)}: ${valueWords(f.field, f.now)}`).join(', ') || '(no other field)',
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
        rows.length === 1 ? `This 1 row of ${removal.set!.label} is not in the list that would be saved, so it goes.` : `These ${rows.length} rows of ${removal.set!.label} are not in the list that would be saved, so they go.`,
        removal.permanent ? 'What goes cannot be found again in the ERP.' : 'What goes can be found again in the ERP.',
        removal.set!.scopeNote ? `Not touched: ${removal.set!.scopeNote}` : '',
      ].filter(Boolean).join(' '),
    rows,
    set: true,
    ...(saves.length ? { saves } : {}),
  };
}

export function removalCard(removal: RemovalRule | undefined, before: unknown, body?: unknown): RemovalCard | null {
  if (!removal || (removal.when && !removal.when(body))) return null;
  const part = !!removal.part;
  const sent = isObj(body) ? body : {};
  // A field this action sends is always shown with what it becomes, whatever its kind and even when it is empty now.
  const read = isObj(before) ? readableFields(before) : [];
  const changed = (isObj(before) ? removalFields(before) : []).filter(r => r.field in sent && !read.some(x => x.field === r.field));
  const rows = [...read, ...changed].map(r => ({
    field: r.field, now: r.now, after: r.field in sent ? sent[r.field] : part ? STAYS : REMOVED,
  }));
  // What the action sends on top of the row: the guest kept on a merge, the reason on a clock-out.
  const extra = Object.keys(sent).filter(k => !rows.some(r => r.field === k)).map(k => ({ field: k, now: '(not on this record)', after: sent[k] }));
  return {
    takes: removal.takes,
    permanent: removal.permanent,
    part,
    afterwards: part ? (removal.permanent ? PART_PERMANENT_LINE : PART_LINE) : removal.permanent ? PERMANENT_LINE : KEPT_LINE,
    rows: [...rows, ...extra],
  };
}

/** The lines the proposal's summary adds for a removal, so the chat shows the same words as the card. */
export function removalSummaryLines(card: RemovalCard, label: string): string[] {
  return [
    `This takes away: ${card.takes} (${label}).`,
    card.afterwards,
    // "Stays" is said once, above the lines it is true of.
    ...(card.rows.some(r => r.after === STAYS) ? ['What it holds now (all of it stays, apart from the part named above):'] : []),
    ...card.rows.map(r => `${card.set ? valueWords('row', r.field) : fieldLabel(r.field)}: ${valueWords(card.set ? 'row' : r.field, r.now)}${r.after === STAYS ? '' : ` -> ${valueWords(r.field, r.after)}`}`),
    ...(card.saves?.length ? ['And this saves:', ...card.saves.map(r => `${card.set ? r.field : fieldLabel(r.field)}: ${valueWords(r.field, r.now)} -> ${valueWords(r.field, r.after)}`)] : []),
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
