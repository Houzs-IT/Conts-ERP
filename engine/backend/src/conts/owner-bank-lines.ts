// ----------------------------------------------------------------------------
// The bank's lines for owners paid on one voucher (chew, 21 Dec 2026: "我可能几个unit一次过完的", "合成一张"). Paid on the Unit
// report makes one voucher for the units ticked (owner-payments.ts), but the bank lists each transfer on a line of its
// own, worded as the bulk payment file words it (Property OS src/lib/bulkPayment.ts): the building, the unit, and what the
// money pays, "MAPLE A1203 PS NOV26". A voucher is matched to those lines as one group, the way a person ticks them, once
// every unit on it has its line: the unit's number, the month's bill and the same money. The days do not matter, and the
// lines may be on several files of the account. One unit short, as when the bank sent a transfer back, and none of it is
// matched: `left` says which, for a person. Where another building has a unit of the same number, the words must name the
// building too: the other one's transfer may be the one on the bank.
//
// Runs on upload and on a statement's "Match the obvious ones now" (scm/routes/accounting-bank.ts), after a transfer the
// bank reversed has left with its reversal. A line in a closed month is never open, so none is touched.
// ----------------------------------------------------------------------------
import { isReversalPair } from '../acc/reversal-pairs';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { fmtSen } from '../scm/shared/format';
import { ownersRef, type OwnerKind } from './owner-invoices';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the acc layer it sits beside */
type Raw = Record<string, any>;

/** A voucher in the ledger that pays owners. `number`: the unit's own, as "A-12-03" or, for a second listing, "A-12-03 (B)". */
export type PaidVoucher = { jeNo: string; pvNumber: string; ref: string; units: Array<{ name: string; building: string; number: string; amountSen: number }> };
/** Every unit the system holds, to tell two of one number apart. */
export type KnownUnit = { building: string; number: string };
/** An open line of the account, money out below zero. `text`: the bank's description and reference. */
export type BankLine = { id: number; amountSen: number; text: string };

const words = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const loose = (s: string): string => words(s).split(' ').join(' ?');
/** "A-12-03 (B)" is the unit A-12-03 and its mark B: the bank's words may leave the mark out. */
const partsOf = (number: string): { unit: string; mark: string } => {
  const m = /^(.*?)\(([^()]*)\)\s*$/.exec(number);
  return { unit: words(m ? m[1]! : number), mark: m ? words(m[2]!) : '' };
};

/** A unit's number as a person may type it: a number with its zeros or without ("1503A" for 15-3A), and the block's letter
 *  left out ("0411" for B04-11). */
const typedByHand = (unit: string): string => (words(unit).match(/[A-Z]+|[0-9]+/g) ?? [])
  .map((g, i) => (/[0-9]/.test(g) ? `0*${Number(g)} ?` : i === 0 ? `(?:${g} ?)?` : `${g} ?`)).join('').replace(/ \?$/, '');

/** The bank's words pay this unit's share or rent: its number, then the bill's kind and month, however spaced. */
export function saysPaid(text: string, unit: string, marks: readonly string[], ref: string, byHand = false): boolean {
  const [kind = '', month = ''] = ref.split(' ');
  const mark = marks.filter(Boolean).map(loose);
  return !!unit && new RegExp(`(?:^| )${byHand ? typedByHand(unit) : loose(unit)}(?: ?(?:${mark.join('|') || '(?!)'}))? ?${kind} ?${month.slice(0, 3)} ?(?:20)?${month.slice(3)}(?: |$)`).test(words(text));
}

/** A building by the first word of its name, as the bank's words have it: the rest is often cut off. */
const headOf = (building: string): string => words(building).split(' ')[0] ?? '';

/** Whether the bank's words may be a unit of these buildings, when others may have one of that number. */
function namesOurs(text: string, ours: readonly string[], ref: string, known: readonly KnownUnit[]): boolean {
  const mine = new Set(ours.map(words)), said = ` ${words(text)} `;
  const others = known.filter((k) => !mine.has(words(k.building)) && (({ unit, mark }) => saysPaid(text, unit, [mark], ref, true))(partsOf(k.number)));
  const named = (building: string): boolean => !!headOf(building) && said.includes(` ${headOf(building)} `);
  return !others.length || (ours.some(named) && !others.some((k) => named(k.building)));
}

/** Which open lines each voucher is, where every one of its units is among them, and what is short of the rest. */
export function planOwnersLines(vouchers: readonly PaidVoucher[], lines: readonly BankLine[], known: readonly KnownUnit[] = []): { matches: Array<{ jeNo: string; pvNumber: string; lines: BankLine[] }>; left: string[] } {
  const taken = new Set<number>();
  const matches: Array<{ jeNo: string; pvNumber: string; lines: BankLine[] }> = [], left: string[] = [];
  for (const v of vouchers) {
    /* Two units of one number, or two listings of one unit, paid the same money are told apart by nothing: as many lines
       as units, then. */
    const alike = new Map<string, { unit: string; amountSen: number; marks: string[]; names: string[]; buildings: string[] }>();
    for (const u of v.units) {
      const { unit, mark } = partsOf(u.number), key = `${unit}|${u.amountSen}`;
      const at = alike.get(key) ?? { unit, amountSen: u.amountSen, marks: [], names: [], buildings: [] };
      at.marks.push(mark);
      at.names.push(u.name);
      at.buildings.push(u.building);
      alike.set(key, at);
    }
    const mine = new Map<number, BankLine>();
    let waiting = [...alike.values()];
    /* The unit's own number first; only for what is left, as a person may have typed it. */
    for (const byHand of [false, true]) {
      waiting = waiting.filter((u) => {
        const hits = lines.filter((l) => !taken.has(l.id) && !mine.has(l.id) && l.amountSen === -u.amountSen && saysPaid(l.text, u.unit, u.marks, v.ref, byHand)
          && namesOurs(l.text, u.buildings, v.ref, known));
        if (hits.length !== u.names.length) return true;
        for (const l of hits) mine.set(l.id, l);
        return false;
      });
    }
    const short = waiting.flatMap((u) => u.names.map((n) => `${n} (${fmtSen(u.amountSen)})`));
    if (!short.length && mine.size) {
      matches.push({ jeNo: v.jeNo, pvNumber: v.pvNumber, lines: [...mine.values()] });
      for (const id of mine.keys()) taken.add(id);
    } else if (mine.size) {
      const more = short.length > 5 ? ` and ${short.length - 5} more` : '';
      left.push(`${v.pvNumber} pays ${v.units.length} units and the bank shows ${mine.size} of them, so it is not matched yet. Not found for ${v.ref}: ${short.slice(0, 5).join(', ')}${more}.`);
    }
  }
  return { matches, left };
}

/** The account's owners' vouchers in the ledger that no bank line is matched to yet. */
async function waitingVouchers(sb: any, companyId: number, accountCode: string): Promise<{ vouchers: PaidVoucher[]; known: KnownUnit[] }> {
  const vouchers = await paginateAll<Raw>((f, t) => sb.from('payment_vouchers').select('id, pv_number, owner_month, owner_kind')
    .eq('company_id', companyId).eq('status', 'POSTED').eq('credit_account_code', accountCode).in('owner_kind', ['PS', 'LT']).order('id').range(f, t));
  if (vouchers.error) throw new Error(vouchers.error.message);
  const byNumber = new Map((vouchers.data ?? []).map((v) => [String(v.pv_number), v]));
  const entries = await chunkIn<Raw>([...byNumber.keys()], (part, f, t) => sb.from('v_gl_entries').select('je_no, source_doc_no, reversed, reversed_by_je, line_id')
    .eq('company_id', companyId).eq('account_code', accountCode).eq('source_type', 'PV').in('source_doc_no', part).order('line_id').range(f, t));
  if (entries.error) throw new Error(entries.error.message);
  const jeOf = new Map(entries.data.filter((e) => !isReversalPair(e)).map((e) => [String(e.source_doc_no), String(e.je_no)]));
  const held = await chunkIn<Raw>([...jeOf.values()], (part, f, t) => sb.from('acc_bank_statement_matches').select('id, je_no').eq('company_id', companyId).in('je_no', part).order('id').range(f, t));
  if (held.error) throw new Error(held.error.message);
  const claimed = new Set(held.data.map((m) => String(m.je_no)));
  const open = [...byNumber].flatMap(([no, v]) => { const jeNo = jeOf.get(no); return jeNo && !claimed.has(jeNo) ? [{ no, v, jeNo }] : []; });
  if (!open.length) return { vouchers: [], known: [] };

  const lines = await chunkIn<Raw>(open.map((o) => String(o.v.id)), (part, f, t) => sb.from('payment_voucher_lines').select('id, pv_id, unit_id, amount_sen').eq('company_id', companyId).in('pv_id', part).order('id').range(f, t));
  if (lines.error) throw new Error(lines.error.message);
  const units = await paginateAll<Raw>((f, t) => sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').order('id').range(f, t));
  if (units.error) throw new Error(units.error.message);
  const unitOf = new Map((units.data ?? []).map((u) => [String(u.id), { building: String(u.building ?? ''), number: String(u.unit_number ?? u.unit_code ?? '') }]));
  const waiting = open.map(({ no, v, jeNo }) => ({
    jeNo, pvNumber: no, ref: ownersRef(v.owner_kind as OwnerKind, String(v.owner_month)),
    units: lines.data.filter((l) => String(l.pv_id) === String(v.id)).map((l) => {
      const { building, number } = unitOf.get(String(l.unit_id)) ?? { building: '', number: '' };
      return { name: `${building} ${number}`.trim() || 'a unit the system does not hold', building, number, amountSen: Number(l.amount_sen) };
    }),
  }));
  return { vouchers: waiting, known: [...unitOf.values()] };
}

/** Matches the owners' vouchers of this statement's account whose transfers are all on the bank. `matched`: the lines that
 *  did, `here` those of this statement. A voucher the database refuses is left for a person, and the rest go on. Reads fail
 *  closed: nothing is matched and the reason is returned. */
export async function applyOwnersPayments(
  sb: any, companyId: number, statement: { id: number; account_code: string },
): Promise<{ ok: true; matched: number; here: number; jeNos: string[]; left: string[] } | { ok: false; reason: string }> {
  try {
    const { vouchers, known } = await waitingVouchers(sb, companyId, statement.account_code);
    if (!vouchers.length) return { ok: true, matched: 0, here: 0, jeNos: [], left: [] };
    const files = await paginateAll<Raw>((f, t) => sb.from('acc_bank_statements').select('id').eq('company_id', companyId).eq('account_code', statement.account_code).order('id').range(f, t));
    if (files.error) throw new Error(files.error.message);
    const raw = await chunkIn<Raw, number>((files.data ?? []).map((s) => Number(s.id)), (part, f, t) => sb.from('acc_bank_statement_lines').select('id, statement_id, description, reference, amount_sen')
      .eq('company_id', companyId).in('statement_id', part).eq('state', 'OPEN').eq('kind', 'OTHER').lt('amount_sen', 0).order('id').range(f, t));
    if (raw.error) throw new Error(raw.error.message);
    const here = new Set(raw.data.filter((l) => Number(l.statement_id) === statement.id).map((l) => Number(l.id)));
    const { matches, left } = planOwnersLines(vouchers, raw.data.map((l) => ({ id: Number(l.id), amountSen: Number(l.amount_sen), text: `${l.description ?? ''} ${l.reference ?? ''}` })), known);

    const done: typeof matches = [];
    for (const m of matches) {
      const ids = m.lines.map((l) => l.id);
      const rows = m.lines.map((l) => ({ bank_line_id: l.id, company_id: companyId, je_no: m.jeNo, amount_sen: l.amountSen, match_reason: 'owners' }));
      const { error: insErr } = await sb.from('acc_bank_statement_matches').insert(rows);
      /* Only lines still open: a person may have matched one since they were read. Then none of this voucher's is. */
      const up = insErr ? null
        : await sb.from('acc_bank_statement_lines').update({ state: 'POSTED', posted_je_no: m.jeNo, updated_at: new Date().toISOString() }).in('id', ids).eq('company_id', companyId).eq('state', 'OPEN').select('id');
      const upErr = up && (up.error ?? ((up.data ?? []).length === ids.length ? null : { message: 'one of its lines was matched to something else just now' }));
      if (upErr) {
        if (up.data?.length) await sb.from('acc_bank_statement_lines').update({ state: 'OPEN', posted_je_no: null, updated_at: new Date().toISOString() }).in('id', up.data.map((l: Raw) => Number(l.id))).eq('company_id', companyId).eq('posted_je_no', m.jeNo);
        await sb.from('acc_bank_statement_matches').delete().eq('company_id', companyId).eq('je_no', m.jeNo).in('bank_line_id', ids);
      }
      const refused = insErr ?? upErr;
      if (refused) left.push(`${m.pvNumber}: every unit is on the bank, but it was not matched (${refused.message}).`);
      else done.push(m);
    }
    const lines = done.flatMap((m) => m.lines);
    return { ok: true, matched: lines.length, here: lines.filter((l) => here.has(l.id)).length, jeNos: done.map((m) => m.jeNo), left };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}
