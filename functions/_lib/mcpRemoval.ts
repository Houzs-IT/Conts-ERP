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

/** What a removal's card holds: the words, whether it is permanent, and the row as it is now, field by field. */
export interface RemovalCard {
  readonly takes: string;
  readonly permanent: boolean;
  /** "Gone for good: it cannot be found again in the ERP." / "Kept: ...". One line, for the card. */
  readonly afterwards: string;
  readonly rows: readonly { readonly field: string; readonly now: unknown }[];
}

export const PERMANENT_LINE = 'Gone for good: once this is approved it cannot be found again in the ERP.';
export const KEPT_LINE = 'Kept: the record itself stays in the ERP and can be found again.';

/** A row's own fields (nothing nested): what the card shows as "now". */
export function removalFields(before: Obj): { field: string; now: unknown }[] {
  return Object.entries(before)
    .filter(([, v]) => v === null || typeof v !== 'object')
    .map(([field, now]) => ({ field, now }));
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

/** The card for a removal, from the row read before. Null when the entry is not a removal. */
export function removalCard(removal: RemovalRule | undefined, before: unknown): RemovalCard | null {
  if (!removal) return null;
  return {
    takes: removal.takes,
    permanent: removal.permanent,
    afterwards: removal.permanent ? PERMANENT_LINE : KEPT_LINE,
    rows: isObj(before) ? removalFields(before) : [],
  };
}

/** The line the proposal's summary adds for a removal, so the chat shows the same words as the card. */
export function removalSummaryLines(card: RemovalCard, label: string): string[] {
  return [
    `This takes away: ${card.takes} (${label}).`,
    card.afterwards,
    ...card.rows.map(r => `${r.field}: ${r.now === null || r.now === '' ? '(empty)' : typeof r.now === 'string' ? r.now : JSON.stringify(r.now)} -> (removed)`),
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
