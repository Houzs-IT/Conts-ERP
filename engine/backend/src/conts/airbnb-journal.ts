// Conts only (not part of Houzs's code): the journal entry for one Airbnb payout (finance, 18 Dec 2026: "i want a
// function to create a journal entry based on the payout breakdown"). Property OS works out the payout's breakdown
// (functions/_lib/airbnbPayouts.ts) and its lines (functions/_lib/airbnbJournal.ts), only once every line in it is
// settled, and forwards them here, on the person's behalf, through the claims router.
//   Dr bank (310-0010) the transfer · Cr reservations, one line per booking · Cr company income by type · Dr host
//   cancellation fees · Cr other Airbnb lines; money taken back goes to the other side.
// Dated on the payout date (finance, 18 Dec 2026: "payout date should be the same as bank arrival date"). One entry per
// payout: the payout's own key is the entry's source document, so sending it twice gives the same entry. It is posted at
// once and shows on the bank's statement as a candidate for the deposit (same amount, within days), matched there.
// Each booking's line names its unit (finance, 21 Dec 2026: entries "with units"; Property OS's units.id, as other Rental
// lines name theirs), so the books read unit by unit; the bank line and a line with no booking name none. A unit the
// system does not hold (public.conts_units) is refused, as a utility bill's is.
// Office staff only (Property OS lets in whoever may edit Airbnb reconciliation):
//   POST /airbnb-journals  { docNo, entryDate, narration, lines: [{ accountCode, debitSen, creditSen, notes?, unitId? }] }
//                          -> { jeNo, jeId, totalSen, status: posted | already_posted }

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { postJournal } from '../acc/engine';
import type { RuleLine } from '../acc/rules';
import type { Staff } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context, untyped as in the routes it sits beside */
type Ctx = any;

export const AIRBNB_SOURCE = 'ABNB';
const DOC_NO = /^ABNB-\d{4}-\d{2}-\d{2}-[0-9a-f]{8,16}$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const CODE = /^[0-9A-Z][0-9A-Z-]{1,19}$/;
const UNIT = /^[A-Za-z0-9_-]{1,64}$/; // a Property OS units.id, as accounting-ledger.ts reads one
const MAX_LINES = 400;

const text = (v: unknown, max: number): string => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

export type AirbnbJournal = { docNo: string; entryDate: string; narration: string; lines: RuleLine[] };

/** The entry as sent, or why it cannot be posted. Every line one side only, in whole sen; the two sides agree. */
export function airbnbJournalOf(raw: unknown): { ok: true; journal: AirbnbJournal } | { ok: false; message: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const docNo = text(b.docNo, 40);
  const entryDate = text(b.entryDate, 10);
  const narration = text(b.narration, 200);
  if (!DOC_NO.test(docNo)) return { ok: false, message: 'The payout is not named.' };
  if (!DAY.test(entryDate)) return { ok: false, message: 'The payout has no date.' };
  if (!Array.isArray(b.lines) || b.lines.length < 2) return { ok: false, message: 'The entry needs at least two lines.' };
  if (b.lines.length > MAX_LINES) return { ok: false, message: `At most ${MAX_LINES} lines in one entry.` };
  const lines: RuleLine[] = [];
  for (const r of b.lines as Array<Record<string, unknown> | null>) {
    const accountCode = text(r?.accountCode, 20).toUpperCase();
    const debitSen = Number(r?.debitSen ?? 0), creditSen = Number(r?.creditSen ?? 0);
    if (!CODE.test(accountCode)) return { ok: false, message: 'A line has no account code.' };
    if (!Number.isSafeInteger(debitSen) || !Number.isSafeInteger(creditSen) || debitSen < 0 || creditSen < 0 || (debitSen > 0) === (creditSen > 0)) {
      return { ok: false, message: `${accountCode}: a line is a debit or a credit, in whole sen.` };
    }
    const unit = String(r?.unitId ?? '').trim();
    if (unit && !UNIT.test(unit)) return { ok: false, message: `${accountCode}: a line names a unit that is not one.` };
    lines.push({ accountCode, debitSen, creditSen, notes: text(r?.notes, 300) || null, department: 'rental', ...(unit ? { unitId: unit } : {}) });
  }
  const dr = lines.reduce((n, l) => n + l.debitSen, 0), cr = lines.reduce((n, l) => n + l.creditSen, 0);
  if (dr !== cr) return { ok: false, message: 'Debits and credits do not agree.' };
  return { ok: true, journal: { docNo, entryDate, narration: narration || `Airbnb payout ${entryDate}`, lines } };
}

/** The units the lines name that the system does not hold, or the read's error. */
async function unknownUnits(sb: any, lines: readonly RuleLine[]): Promise<{ missing: string[] } | { error: string }> {
  const ids = [...new Set(lines.map(l => l.unitId).filter((u): u is string => !!u))];
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.schema('public').from('conts_units').select('id').in('id', ids.slice(i, i + 100));
    if (error) return { error: error.message };
    for (const u of (data ?? []) as Array<{ id: string }>) known.add(u.id);
  }
  return { missing: ids.filter(u => !known.has(u)) };
}

export async function postAirbnbJournalHandler(c: Ctx): Promise<Response> {
  if ((c.get('staff') as Staff).field) return c.json({ error: 'forbidden', message: 'Airbnb journal entries are made by finance.' }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const got = airbnbJournalOf(raw);
  if (!got.ok) return c.json({ error: 'bad_entry', message: got.message }, 400);
  const { docNo, entryDate, narration, lines } = got.journal;
  const units = await unknownUnits(c.get('supabase'), lines);
  if ('error' in units) return c.json({ error: 'read_failed', reason: units.error }, 500);
  if (units.missing.length) return c.json({ error: 'bad_entry', message: 'A line names a unit the system does not hold.' }, 400);
  const out = await postJournal(c.get('supabase'), { companyId: co.companyId, entryDate, sourceType: AIRBNB_SOURCE, sourceDocNo: docNo, narration, lines });
  if (!out.ok) return c.json({ error: 'not_posted', message: `${out.reason ?? out.status}` }, 409);
  return c.json({ jeNo: out.jeNo, jeId: out.jeId, totalSen: out.totalSen, status: out.status }, out.status === 'posted' ? 201 : 200);
}

export function airbnbJournalRoutes(r: { post: (p: string, h: (c: Ctx) => Promise<Response>) => unknown }): void {
  r.post('/airbnb-journals', postAirbnbJournalHandler);
}
