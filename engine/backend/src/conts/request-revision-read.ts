// Conts only (not part of Houzs's code): what a revised quotation or invoice says, line by line, beside the paper it
// replaces (request-revisions.ts; finance, 31 Dec 2026: "use OCR to read what the changes are between new and old
// quotation, then I select the account code and edit the line changes by myself"). Read once and kept on the revision.
// The reading is a help: finance corrects the lines before accepting. A paper that cannot be read leaves them to type.
import { toBase64 } from '../scm/lib/scan-ocr';
import { BILL_MODEL, MAX_FILES_PER_BILL, extractOneBill } from '../acc/bill-extract';
import { requestAiTag } from '../services/aiUsage';
import { compareLines, type ReadLine } from './ap-invoice-change';
import type { PaperRead, RevisionRow } from './request-revisions';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
export type RevisionPaper = { id: string; r2_key: string; file_name: string; mime: string; revision_id: string | null; official_doc: boolean | null; created_at: string };

/** The new papers of a revision, and those of the document it replaces: the last one accepted on the same bill, else the
 *  formal invoice once the bill is one, else what came with the request. */
export async function papersOf(sb: Db, rev: RevisionRow, before: RevisionRow | null, billIsInvoice: boolean): Promise<{ now: RevisionPaper[]; old: RevisionPaper[] }> {
  const { data, error } = await sb.from('payment_request_files').select('id, r2_key, file_name, mime, revision_id, official_doc, created_at').eq('request_id', rev.request_id).order('created_at');
  if (error) throw new Error(error.message);
  const all = (data ?? []) as RevisionPaper[];
  const first = all.filter((f) => !f.revision_id), formal = first.filter((f) => f.official_doc === true);
  return {
    now: all.filter((f) => f.revision_id === rev.id),
    old: before ? all.filter((f) => f.revision_id === before.id) : billIsInvoice && formal.length ? formal : first.filter((f) => f.official_doc !== true),
  };
}

const sameFiles = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
async function readPaper(c: Ctx, key: string, papers: RevisionPaper[]): Promise<PaperRead | null> {
  if (papers.length === 0) return null;
  const files: Array<{ name: string; mime: string; dataBase64: string }> = [];
  for (const p of papers.slice(0, MAX_FILES_PER_BILL)) {
    const obj = await c.env?.SLIPS?.get(p.r2_key);
    if (!obj) return null;
    files.push({ name: p.file_name, mime: p.mime, dataBase64: toBase64(await obj.arrayBuffer()) });
  }
  const got = await extractOneBill(key, files, requestAiTag(c, 'formal_invoice', BILL_MODEL));
  if (!got.ok) return null;
  const e = got.extraction;
  return {
    files: papers.map((p) => p.id), vendorName: e.vendorName, number: e.invoiceNumber?.trim().toUpperCase() || null, date: e.invoiceDate, totalSen: e.totalSen,
    lines: e.lines.filter((l) => l.amountSen != null && l.amountSen !== 0).map((l) => ({ description: (l.description ?? '').trim() || 'Item', amountSen: Number(l.amountSen) })),
  };
}

/** Both papers read, kept on the revision; what is kept already is not read again. False: nothing could be read. */
export async function readRevision(c: Ctx, sb: Db, rev: RevisionRow, before: RevisionRow | null, billIsInvoice: boolean): Promise<{ ok: true; reads: NonNullable<RevisionRow['reads']> } | { ok: false; status: 502 | 503; message: string }> {
  const papers = await papersOf(sb, rev, before, billIsInvoice);
  const kept = { ...rev.reads };
  const has = (r: PaperRead | undefined, of: RevisionPaper[]) => !!r && sameFiles(r.files, of.map((f) => f.id));
  if (!has(kept.old, papers.old)) delete kept.old;
  if (!has(kept.new, papers.now)) delete kept.new;
  /* The last accepted document was read when it was new. */
  if (!kept.old && before?.reads?.new && has(before.reads.new, papers.old)) kept.old = before.reads.new;
  if (kept.new && (kept.old || papers.old.length === 0)) return { ok: true, reads: kept };
  const key = (c.env as { ANTHROPIC_API_KEY?: string } | undefined)?.ANTHROPIC_API_KEY;
  if (!key) return { ok: false, status: 503, message: 'Reading papers is not set up yet. Type the lines in.' };
  const [now, old] = await Promise.all([kept.new ?? readPaper(c, key, papers.now), kept.old ?? readPaper(c, key, papers.old)]);
  if (!now) return { ok: false, status: 502, message: 'The paper could not be read just now. Try again, or type the lines in.' };
  const reads = { new: now, ...(old ? { old } : {}) };
  const { error } = await sb.from('payment_request_revisions').update({ reads }).eq('id', rev.id);
  if (error) return { ok: false, status: 502, message: 'What was read could not be kept. Try again.' };
  return { ok: true, reads };
}

export type LineRow = { description: string; oldSen: number; newSen: number; accountCode: string | null };
type Booked = { description: string | null; debit_account_code: string; amount_sen: number };
const sum = (ls: readonly ReadLine[]) => ls.reduce((n, l) => n + l.amountSen, 0);
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
/** Old beside new, for the reviewer and finance: the old paper's lines when they add up to what is booked, else the bill's
 *  own. An old line starts on the account it was booked on; a new one waits for finance to choose. */
export function lineRows(reads: RevisionRow['reads'], booked: readonly Booked[], billTotalSen: number): LineRow[] {
  const own = booked.map((l) => ({ description: l.description ?? 'Item', amountSen: Number(l.amount_sen) }));
  const old = reads?.old && sum(reads.old.lines) === billTotalSen ? reads.old.lines : own;
  const codes = [...new Set(booked.map((l) => l.debit_account_code))];
  const accountOf = (d: string) => (codes.length === 1 ? codes[0]! : booked.find((l) => plain(l.description ?? '') === plain(d))?.debit_account_code ?? null);
  const rows = reads?.new ? compareLines(old, reads.new.lines) : old.map((o) => ({ description: o.description, oldSen: o.amountSen, newSen: o.amountSen }));
  return rows.map((r) => ({ ...r, accountCode: r.oldSen !== 0 ? accountOf(r.description) : null }));
}
