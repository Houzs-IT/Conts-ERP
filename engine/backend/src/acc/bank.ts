/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped throughout the acc layer (as in Houzs, where this code comes from) */
import type { BankColumnMap, BankParseConfig } from './bank-parse';
import type { BankRecognitionRule, PayableBatch, PayoutAdviceForMatch, QrReportForMatch } from './bank-match';
import type { LedgerMovement } from './bank-reconcile';
import { lockMonthOf, monthAsDate, monthFromDate, type MonthLock } from './bank-lock';
import { isReversalPair } from './reversal-pairs';
import { lineForRepeats, type LineForRepeats } from './bank-repeats';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';

export type BankStatementConfig = {
  id: number;
  account_code: string;
  bank_code: string;
  account_no: string | null;
  statement_format: string;
  delimiter: string | null;
  amount_format: 'decimal' | 'integer-sen';
  credit_indicator: string;
  column_map: BankColumnMap;
  is_active: boolean;
};

type Fail = { ok: false; reason: string };

export async function loadBankConfigs(
  sb: any, companyId: number,
): Promise<{ ok: true; configs: BankStatementConfig[] } | Fail> {
  const { data, error } = await sb.from('acc_bank_statement_config')
    .select('id, account_code, bank_code, account_no, statement_format, delimiter, amount_format, credit_indicator, column_map, is_active')
    .eq('company_id', companyId)
    .order('account_code');
  if (error) return { ok: false, reason: error.message };
  return { ok: true, configs: ((data ?? []) as BankStatementConfig[]) };
}

export async function loadBankConfig(
  sb: any, companyId: number, accountCode: string,
): Promise<{ ok: true; config: BankStatementConfig } | Fail> {
  const all = await loadBankConfigs(sb, companyId);
  if (!all.ok) return all;
  const found = all.configs.find((c) => c.account_code === accountCode);
  if (!found) {
    const known = all.configs.map((c) => `${c.account_code} (${c.bank_code})`).join(', ');
    return {
      ok: false,
      reason: `No statement format is set up for account ${accountCode} in this company.`
        + (known ? ` Configured here: ${known}.` : ' No bank account is configured here at all.'),
    };
  }
  return { ok: true, config: found };
}

export const parseConfigFrom = (
  cfg: BankStatementConfig, statementMonth?: string | null,
): BankParseConfig => ({
  code: `${cfg.bank_code} ${cfg.account_code}`,
  delimiter: cfg.delimiter ?? undefined,
  columnMap: cfg.column_map,
  amountFormat: cfg.amount_format,
  creditIndicator: cfg.credit_indicator,
  statement_format: cfg.statement_format,
  statementMonth: statementMonth ?? null,
});

export async function loadRecognitionRules(
  sb: any,
): Promise<{ ok: true; rules: BankRecognitionRule[] } | Fail> {
  const { data, error } = await sb.from('acc_bank_recognition_rules')
    .select('acquirer_code, pattern, match_field, trading_date_pattern, merchant_pattern, sort_order, is_active')
    .eq('is_active', true)
    .order('sort_order');
  if (error) return { ok: false, reason: error.message };
  const rows = (data ?? []) as Array<Record<string, any>>;
  return {
    ok: true,
    rules: rows.map((r) => ({
      acquirerCode: String(r.acquirer_code),
      pattern: String(r.pattern),
      field: (r.match_field ?? 'both') as BankRecognitionRule['field'],
      tradingDatePattern: r.trading_date_pattern ?? null,
      merchantPattern: r.merchant_pattern ?? null,
    })),
  };
}

/**
 * The merchant statements that are RECONCILED and still owed money.
 *
 * Reconciled only — the owner's rule, 核对完了没有问题才会显示去 bank statement
 * 的 reconciliation. A statement whose lines are still undecided must not be
 * claimable by a bank credit, or the money would land against a total that is
 * still moving.
 */
export async function loadPayableBatches(
  sb: any, companyId: number,
): Promise<{ ok: true; batches: PayableBatch[] } | Fail> {
  const [batchRes, rowRes, recRes, chargeRes] = await Promise.all([
    sb.from('acc_settlement_batches')
      .select('id, acquirer_code, file_name, period_from, period_to, net_sen, stated_net_sen')
      .eq('company_id', companyId),
    sb.from('acc_settlement_rows')
      .select('batch_id, confirmed_at, bucket').eq('company_id', companyId),
    sb.from('acc_settlement_receipts')
      .select('batch_id, amount_sen, charge_sen').eq('company_id', companyId),
    sb.from('acc_settlement_payout_batches')
      .select('batch_id, charge_sen').eq('company_id', companyId),
  ]);
  if (batchRes.error) return { ok: false, reason: batchRes.error.message };
  if (rowRes.error) return { ok: false, reason: rowRes.error.message };
  if (recRes.error) return { ok: false, reason: recRes.error.message };
  if (chargeRes.error) return { ok: false, reason: chargeRes.error.message };

  const openByBatch = new Map<number, number>();
  for (const r of (rowRes.data ?? []) as Array<Record<string, any>>) {
    const id = Number(r.batch_id);
    const open = !r.confirmed_at && r.bucket !== 'IGNORED' ? 1 : 0;
    openByBatch.set(id, (openByBatch.get(id) ?? 0) + open);
  }
  const receivedByBatch = new Map<number, number>();
  const chargedByBatch = new Map<number, number>();
  for (const r of (recRes.data ?? []) as Array<Record<string, any>>) {
    const id = Number(r.batch_id);
    receivedByBatch.set(id, (receivedByBatch.get(id) ?? 0) + Number(r.amount_sen ?? 0));
    chargedByBatch.set(id, (chargedByBatch.get(id) ?? 0) + Number(r.charge_sen ?? 0));
  }
  for (const r of (chargeRes.data ?? []) as Array<{ batch_id: number | null; charge_sen: number | null }>) {
    if (r.batch_id == null) continue;
    const id = Number(r.batch_id);
    chargedByBatch.set(id, (chargedByBatch.get(id) ?? 0) + Number(r.charge_sen ?? 0));
  }

  const batches: PayableBatch[] = [];
  for (const b of (batchRes.data ?? []) as Array<Record<string, any>>) {
    const id = Number(b.id);
    if ((openByBatch.get(id) ?? 0) > 0) continue;
    const payableSen = Number(b.stated_net_sen ?? b.net_sen ?? 0);
    const outstandingSen = payableSen - (receivedByBatch.get(id) ?? 0) - (chargedByBatch.get(id) ?? 0);
    if (outstandingSen === 0) continue;
    batches.push({
      id,
      acquirerCode: String(b.acquirer_code),
      fileName: b.file_name ?? undefined,
      periodFrom: String(b.period_from ?? ''),
      periodTo: String(b.period_to ?? ''),
      payableSen,
      outstandingSen,
    });
  }
  return { ok: true, batches };
}

export async function loadQrReports(
  sb: any, companyId: number,
): Promise<{ ok: true; reports: QrReportForMatch[] } | Fail> {
  const rows = await paginateAll<Record<string, any>>((f, t) => sb
    .from('acc_settlement_rows').select('id, batch_id, line_no, txn_date, gross_sen, confirmed_at')
    .eq('company_id', companyId).eq('channel', 'QR').order('id').range(f, t));
  if (rows.error) return { ok: false, reason: `QR lines: ${rows.error.message}` };
  const qrRows = rows.data ?? [];
  if (qrRows.length === 0) return { ok: true, reports: [] };

  const batchIds = [...new Set(qrRows.map((r) => Number(r.batch_id)))];
  const batches = await chunkIn<Record<string, any>, number>(batchIds, (ids, f, t) => sb
    .from('acc_settlement_batches').select('id, acquirer_code, file_name, period_from, period_to')
    .eq('company_id', companyId).in('id', ids).order('id').range(f, t));
  if (batches.error) return { ok: false, reason: `QR reports: ${batches.error.message}` };

  const links = await chunkIn<Record<string, any>, number>(qrRows.map((r) => Number(r.id)), (ids, f, t) => sb
    .from('acc_settlement_matches').select('settlement_row_id, payment_source, payment_id, doc_no, amount_sen')
    .eq('company_id', companyId).in('settlement_row_id', ids).order('id').range(f, t));
  if (links.error) return { ok: false, reason: `QR sales: ${links.error.message}` };

  /* Each sale's LIVE entry — a payment corrected since is reversed and booked
     again, and only the standing one is the money on the bank account. */
  const paymentIds = [...new Set(links.data.map((l) => String(l.payment_id)))];
  const jes = paymentIds.length === 0 ? { data: [] as Array<Record<string, any>>, error: null } : await chunkIn<Record<string, any>>(paymentIds, (ids, f, t) => sb
    .from('journal_entries').select('id, je_no, source_type, source_doc_no, reversed')
    .eq('company_id', companyId).in('source_type', ['SOPAY', 'SIPAY']).in('source_doc_no', ids).eq('posted', true)
    .order('id').range(f, t));
  if (jes.error) return { ok: false, reason: `QR sales' entries: ${jes.error.message}` };
  const live = jes.data.filter((e) => e.reversed !== true);
  const legs = live.length === 0 ? { data: [] as Array<Record<string, any>>, error: null } : await chunkIn<Record<string, any>>(live.map((e) => String(e.id)), (ids, f, t) => sb
    .from('journal_entry_lines').select('journal_entry_id, account_code, debit_sen')
    .in('journal_entry_id', ids).order('journal_entry_id').range(f, t));
  if (legs.error) return { ok: false, reason: `QR sales' entry lines: ${legs.error.message}` };
  const debitsOf = new Map<string, string[]>();
  for (const l of legs.data) {
    if (Number(l.debit_sen ?? 0) <= 0) continue;
    const id = String(l.journal_entry_id);
    debitsOf.set(id, [...new Set([...(debitsOf.get(id) ?? []), String(l.account_code)])]);
  }
  const entryOf = new Map<string, { jeNo: string; accounts: string[] }>();
  for (const e of live) entryOf.set(`${String(e.source_type)}:${String(e.source_doc_no)}`, { jeNo: String(e.je_no), accounts: debitsOf.get(String(e.id)) ?? [] });

  const reports: QrReportForMatch[] = [];
  for (const b of batches.data) {
    const mine = qrRows.filter((r) => Number(r.batch_id) === Number(b.id)).sort((x, y) => Number(x.line_no) - Number(y.line_no));
    const ids = new Set(mine.map((r) => Number(r.id)));
    reports.push({
      batchId: Number(b.id),
      fileName: b.file_name == null ? null : String(b.file_name),
      acquirerCode: String(b.acquirer_code),
      periodFrom: String(b.period_from ?? '').slice(0, 10),
      periodTo: String(b.period_to ?? '').slice(0, 10),
      lines: mine.map((r) => ({ lineNo: Number(r.line_no), txnDate: String(r.txn_date).slice(0, 10), grossSen: Number(r.gross_sen), linked: r.confirmed_at != null })),
      sales: links.data.filter((l) => ids.has(Number(l.settlement_row_id))).map((l) => {
        const entry = entryOf.get(`${String(l.payment_source)}:${String(l.payment_id)}`);
        return { docNo: l.doc_no == null ? null : String(l.doc_no), amountSen: Number(l.amount_sen), jeNo: entry?.jeNo ?? null, accounts: entry?.accounts ?? [] };
      }),
    });
  }
  return { ok: true, reports };
}

export async function loadPayoutAdvices(
  sb: any, companyId: number,
): Promise<{ ok: true; payouts: PayoutAdviceForMatch[] } | Fail> {
  const [payoutRes, dayRes] = await Promise.all([
    sb.from('acc_settlement_payouts')
      .select('id, acquirer_code, file_name, advice_date, net_sen')
      .eq('company_id', companyId),
    sb.from('acc_settlement_payout_batches')
      .select('payout_id, settled_on, net_sen')
      .eq('company_id', companyId),
  ]);
  if (payoutRes.error) return { ok: false, reason: payoutRes.error.message };
  if (dayRes.error) return { ok: false, reason: dayRes.error.message };

  const daysByPayout = new Map<number, Array<{ settledOn: string; netSen: number }>>();
  for (const d of (dayRes.data ?? []) as Array<Record<string, any>>) {
    const id = Number(d.payout_id);
    const at = daysByPayout.get(id) ?? [];
    at.push({ settledOn: String(d.settled_on).slice(0, 10), netSen: Number(d.net_sen ?? 0) });
    daysByPayout.set(id, at);
  }

  return {
    ok: true,
    payouts: ((payoutRes.data ?? []) as Array<Record<string, any>>).map((p) => ({
      id: Number(p.id),
      acquirerCode: String(p.acquirer_code),
      fileName: p.file_name == null ? null : String(p.file_name),
      adviceDate: p.advice_date == null ? null : String(p.advice_date).slice(0, 10),
      netSen: Number(p.net_sen ?? 0),
      days: daysByPayout.get(Number(p.id)) ?? [],
    })),
  };
}

/**
 * Every posted movement on one account, up to a date.
 *
 * scm.v_gl_entries is the posted-ledger read every balance in this system goes
 * through, so the reconciliation cannot disagree with the general ledger — it
 * is reading the same rows.
 *
 * A reversed entry and its contra are left out together — the same predicate
 * every statement reads (acc/reversal-pairs.ts, docs/bugs/0923): they net to
 * nothing and the bank statement will show neither.
 */
export async function loadAccountLedger(
  sb: any, companyId: number, accountCode: string, upTo: string,
): Promise<{ ok: true; movements: LedgerMovement[] } | Fail> {
  /* Paged (Conts #334): a bank account passes 1,000 ledger lines within a year,
     and an unpaged read got the first 1,000 and no error, so the rest of the
     postings read as "not in the books". line_id keeps the pages stable. */
  const { data, error } = await paginateAll<Record<string, any>>((lo, hi) => sb.from('v_gl_entries')
    .select('je_no, entry_date, source_type, source_doc_no, debit_sen, credit_sen, notes, party_name, reversed, reversed_by_je')
    .eq('company_id', companyId)
    .eq('account_code', accountCode)
    .lte('entry_date', upTo)
    .order('line_id')
    .range(lo, hi));
  if (error) return { ok: false, reason: error.message };

  const byJe = new Map<string, LedgerMovement>();
  for (const r of (data ?? []) as Array<Record<string, any>>) {
    if (isReversalPair(r)) continue;
    const jeNo = String(r.je_no ?? '');
    const at = byJe.get(jeNo);
    if (at) {
      at.debitSen += Number(r.debit_sen ?? 0);
      at.creditSen += Number(r.credit_sen ?? 0);
    } else {
      byJe.set(jeNo, {
        jeNo,
        entryDate: String(r.entry_date ?? '').slice(0, 10),
        sourceType: r.source_type ?? null,
        sourceDocNo: r.source_doc_no ?? null,
        debitSen: Number(r.debit_sen ?? 0),
        creditSen: Number(r.credit_sen ?? 0),
        notes: r.notes ?? null,
        partyName: (r.party_name as string | null | undefined) ?? null,
      });
    }
  }
  return { ok: true, movements: [...byJe.values()].sort((a, b) => a.entryDate.localeCompare(b.entryDate)) };
}

export async function loadEntryDetails(
  sb: any, companyId: number, accountCode: string, jeNos: readonly string[],
): Promise<{ ok: true; detailOf: Map<string, string> } | Fail> {
  const detailOf = new Map<string, string>();
  const wanted = [...new Set(jeNos.filter(Boolean))];
  if (wanted.length === 0) return { ok: true, detailOf };
  const { data, error } = await chunkIn<Record<string, any>>(wanted, (ids, f, t) => sb.from('v_gl_entries')
    .select('je_no, account_code, notes, line_id')
    .eq('company_id', companyId).neq('account_code', accountCode).in('je_no', ids)
    .order('line_id').range(f, t));
  if (error) return { ok: false, reason: error.message };
  for (const r of data) {
    const je = String(r.je_no ?? '');
    const note = String(r.notes ?? '').trim();
    if (je && note && !detailOf.has(je)) detailOf.set(je, note);
  }
  return { ok: true, detailOf };
}

export const jeNosOf = (value: unknown): string[] =>
  String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export async function loadClaimedElsewhere(
  sb: Parameters<typeof loadAccountLedger>[0], companyId: number, accountCode: string, exceptStatementId: number | null,
  upTo: string | null = null,
): Promise<{ ok: true; claimed: Set<string>; firstPeriodFrom: string | null } | Fail> {
  const { data: stmts, error: sErr } = await paginateAll<{ id: number; period_from: string | null }>((lo, hi) => sb.from('acc_bank_statements')
    .select('id, period_from').eq('company_id', companyId).eq('account_code', accountCode).order('id').range(lo, hi));
  if (sErr) return { ok: false, reason: sErr.message };
  const all = stmts ?? [];
  const firstPeriodFrom = all.map((s) => String(s.period_from ?? '').slice(0, 10)).filter(Boolean).sort()[0] ?? null;
  const ids = all.map((s) => Number(s.id)).filter((id) => id !== exceptStatementId);
  const claimed = new Set<string>();
  if (ids.length === 0) return { ok: true, claimed, firstPeriodFrom };

  const { data: lines, error: lErr } = await chunkIn<{ id: number; posted_je_no: string | null; booked_on: string | null }, number>(ids, (batch, lo, hi) => sb.from('acc_bank_statement_lines')
    .select('id, posted_je_no, state, booked_on').eq('company_id', companyId).in('statement_id', batch).eq('state', 'POSTED')
    .order('id').range(lo, hi));
  if (lErr) return { ok: false, reason: lErr.message };
  const posted = lines
    .filter((l) => upTo == null || String(l.booked_on ?? '').slice(0, 10) <= upTo);
  for (const l of posted) for (const je of jeNosOf(l.posted_je_no)) claimed.add(je);

  const postedIds = posted.map((l) => Number(l.id));
  if (postedIds.length > 0) {
    const { data: matches, error: mErr } = await chunkIn<{ je_no: string }, number>(postedIds, (batch, lo, hi) => sb.from('acc_bank_statement_matches')
      .select('bank_line_id, je_no').eq('company_id', companyId).in('bank_line_id', batch).order('id').range(lo, hi));
    if (mErr) return { ok: false, reason: mErr.message };
    for (const m of matches) claimed.add(String(m.je_no));
  }
  return { ok: true, claimed, firstPeriodFrom };
}

export const claimedSetFor = (
  elsewhere: { claimed: Set<string>; firstPeriodFrom: string | null },
  ledger: Array<{ jeNo: string; entryDate: string }>,
): Set<string> => {
  const out = new Set(elsewhere.claimed);
  if (elsewhere.firstPeriodFrom) {
    for (const l of ledger) if (l.entryDate < elsewhere.firstPeriodFrom) out.add(l.jeNo);
  }
  return out;
};

/**
 * The LIVE lock on one month of one account, or null.
 *
 * Lives here rather than beside the lock routes because it is a read, and
 * because every guarded write in layer 4 has to make it — a guard that imported
 * from a route module would put a cycle between the two files that need it most
 * (owner, 2026-09-08: 还有lock 起来不可以随便碰).
 *
 * A released lock is NOT live: the row stays for ever as the record that the
 * month was closed and reopened, and only `released_at IS NULL` stops a write.
 */
export async function loadLiveMonthLock(
  sb: any, companyId: number, accountCode: string, month: string,
): Promise<{ ok: true; lock: MonthLock | null } | Fail> {
  const { data, error } = await sb.from('acc_bank_month_locks')
    .select('account_code, period_month, locked_by, locked_at, lock_note,'
      + ' closing_statement_sen, closing_ledger_sen, difference_sen, statement_count, was_complete')
    .eq('company_id', companyId)
    .eq('account_code', accountCode)
    .eq('period_month', monthAsDate(month))
    .is('released_at', null)
    .maybeSingle();
  if (error) return { ok: false, reason: error.message };
  if (!data) return { ok: true, lock: null };
  const r = data as Record<string, any>;
  return {
    ok: true,
    lock: {
      accountCode: String(r.account_code),
      month: monthFromDate(String(r.period_month ?? '')),
      lockedBy: r.locked_by == null ? null : String(r.locked_by),
      lockedAt: String(r.locked_at ?? ''),
      lockNote: r.lock_note == null ? null : String(r.lock_note),
      closingStatementSen: r.closing_statement_sen == null ? null : Number(r.closing_statement_sen),
      closingLedgerSen: r.closing_ledger_sen == null ? null : Number(r.closing_ledger_sen),
      differenceSen: r.difference_sen == null ? null : Number(r.difference_sen),
      statementCount: Number(r.statement_count ?? 0),
      wasComplete: r.was_complete === true,
    },
  };
}

export async function loadLineMonth(
  sb: any, companyId: number, lineId: number,
): Promise<{ ok: true; found: false } | { ok: true; found: true; accountCode: string; month: string } | Fail> {
  const { data: lineRow, error } = await sb.from('acc_bank_statement_lines')
    .select('booked_on, statement_id')
    .eq('id', lineId).eq('company_id', companyId).maybeSingle();
  if (error) return { ok: false, reason: error.message };
  if (!lineRow) return { ok: true, found: false };
  const line = lineRow as Record<string, any>;

  const { data: stmtRow, error: sErr } = await sb.from('acc_bank_statements')
    .select('account_code')
    .eq('id', Number(line.statement_id)).eq('company_id', companyId).maybeSingle();
  if (sErr) return { ok: false, reason: sErr.message };
  const accountCode = stmtRow == null ? '' : String((stmtRow as Record<string, any>).account_code ?? '');
  /* A line whose statement cannot be found is not a line this guard can clear.
     Saying so is a refusal the operator can act on; assuming "not locked" is
     the failure this whole function exists to prevent. */
  if (!accountCode) {
    return { ok: false, reason: `bank line ${lineId} has no statement to check a lock against` };
  }
  return { ok: true, found: true, accountCode, month: lockMonthOf(String(line.booked_on).slice(0, 10)) };
}

export async function loadLinesForRepeats(
  sb: any, companyId: number, accountCode: string,
): Promise<{ ok: true; lines: LineForRepeats[] } | Fail> {
  const stmts = await paginateAll<{ id: number; file_name: string | null }>((lo, hi) => sb.from('acc_bank_statements')
    .select('id, file_name').eq('company_id', companyId).eq('account_code', accountCode).order('id').range(lo, hi));
  if (stmts.error) return { ok: false, reason: stmts.error.message };
  const fileOf = new Map((stmts.data ?? []).map((s) => [Number(s.id), String(s.file_name ?? `statement ${s.id}`)]));
  const rows = await chunkIn<Record<string, any>, number>([...fileOf.keys()], (batch, lo, hi) => sb.from('acc_bank_statement_lines')
    .select('id, statement_id, line_no, booked_on, description, reference, amount_sen, state, kind, posted_je_no')
    .eq('company_id', companyId).in('statement_id', batch).order('id').range(lo, hi));
  if (rows.error) return { ok: false, reason: rows.error.message };
  return {
    ok: true,
    lines: rows.data.map((r) => {
      const state = String(r.state ?? '');
      const file = fileOf.get(Number(r.statement_id)) ?? `statement ${r.statement_id}`;
      return lineForRepeats(r, r.posted_je_no
        ? String(r.posted_je_no)
        : `${file}${state === 'OPEN' ? ' (still open there)' : state === 'IGNORED' ? ' (left out there)' : ''}`);
    }),
  };
}

type Rows = { data: Array<Record<string, any>>; error: { message: string } | null };

export async function loadStatementLines(
  sb: any, companyId: number, statementIds: readonly number[], fields: string,
): Promise<Rows> {
  if (statementIds.length === 0) return { data: [], error: null };
  const res = await chunkIn<Record<string, any>, number>([...statementIds], (batch, lo, hi) => sb.from('acc_bank_statement_lines')
    .select(fields).eq('company_id', companyId).in('statement_id', batch).order('id').range(lo, hi));
  if (res.error) return { data: [], error: res.error };
  const data = [...res.data].sort((a, b) =>
    String(a.booked_on ?? '').localeCompare(String(b.booked_on ?? ''))
    || Number(a.line_no ?? 0) - Number(b.line_no ?? 0)
    || Number(a.id ?? 0) - Number(b.id ?? 0));
  return { data, error: null };
}

export async function loadLineMatches(sb: any, companyId: number, lineIds: readonly number[], fields: string): Promise<Rows> {
  if (lineIds.length === 0) return { data: [], error: null };
  const res = await chunkIn<Record<string, any>, number>([...lineIds], (batch, lo, hi) => sb.from('acc_bank_statement_matches')
    .select(fields).eq('company_id', companyId).in('bank_line_id', batch).order('id').range(lo, hi));
  return { data: res.error ? [] : res.data, error: res.error };
}

/** Every match row of the company, paged: a company's matches pass 1,000 long
    before any one account's lines do, and a dropped match row turned a
    reconciled line back into an unexplained one (Conts #334). */
export async function loadCompanyMatches(sb: any, companyId: number, fields: string): Promise<Rows> {
  const res = await paginateAll<Record<string, any>>((lo, hi) => sb.from('acc_bank_statement_matches')
    .select(fields).eq('company_id', companyId).order('id').range(lo, hi));
  return { data: res.data ?? [], error: res.error };
}
