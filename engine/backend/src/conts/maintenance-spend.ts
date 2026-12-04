// ----------------------------------------------------------------------------
// Conts only (not part of Houzs's code): Maintenance spend (chew, 4 Dec 2026): what staff spent on maintenance in a
// month, one row per receipt line. chew: "我想要一个list 可以看到maintenance task 时spend的价钱".
//
//   GET /accounting/reports/maintenance-spend?month=YYYY-MM
//
// A receipt line counts when it is for a maintenance job (handed in from the job's Claim box in Property OS) or on the
// Maintenance sub-department (handed in from the Receipts page, usually naming a unit). The Maintenance sub-department
// is the one mapped to the staff department of kind maintenance, as a job's line starts on it (claims-lines.ts).
// The month is the receipt's spend date. Rejected and replaced receipts are left out; every other status counts and is
// shown, so a receipt still waiting for finance's check is listed too.
//
// A receipt kept on a job only as a photo, or as a store-only file, has no amount and is not a receipt: it is not here.
// On 4 Dec 2026, B-17-03A's RM 9.50 drain pipe of 11 Nov was such a photo (chew asked whether it was captured).
//
// Each row: the spend date, the unit, the job, what was bought (the line's description, else the receipt's note), the
// shop, the line's amount, and the receipt's number, status, files and who handed it in.
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { loadSubDepartments } from './sub-departments';
import { allRows, filesOf, inChunks, linesOf, monthRange, staffNames, type ReceiptLineRow, type ReceiptRow } from './petty-cash-store';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes it serves */
type Ctx = any;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Receipts that never stood: one finance rejected, or one its person replaced with another. */
const LEFT_OUT = new Set(['REJECTED', 'REPLACED']);
/** Only what the list shows: never the bank details a claim may carry. */
const COLS = 'id, receipt_no, submitter_user_id, spend_date, vendor_name, note, status';
type Receipt = Pick<ReceiptRow, 'id' | 'receipt_no' | 'submitter_user_id' | 'spend_date' | 'vendor_name' | 'note' | 'status'>;

export type SpendRow = {
  receiptId: string; receiptNo: string; lineId: string; spendDate: string;
  unitId: string | null; unitLabel: string | null; jobId: string | null; jobTitle: string | null;
  what: string | null; shop: string | null; amountSen: number; status: string; handedInBy: string;
  files: Array<{ id: string; fileName: string; mime: string }>;
};
export type MaintenanceSpend = {
  month: string; from: string; to: string;
  /** The Maintenance sub-department's name; null when none is mapped, so only lines on a job are found. */
  maintenance: string | null;
  rows: SpendRow[];
  totals: { lines: number; amountSen: number; onJob: { lines: number; amountSen: number }; noJob: { lines: number; amountSen: number } };
};

/** The Maintenance sub-department: the one mapped to a staff department of kind maintenance. */
async function maintenanceSub(sb: any, companyId: number): Promise<{ id: string; name: string } | null> {
  const loaded = await loadSubDepartments(sb, companyId);
  if (!loaded.ok) throw new Error(`maintenance spend: ${loaded.error}`);
  const { data, error } = await sb.schema('public').from('conts_departments').select('id, kind').eq('kind', 'maintenance');
  if (error) throw new Error(`maintenance spend: departments: ${(error as { message?: string }).message ?? 'failed'}`);
  const depts = new Set(((data ?? []) as Array<{ id: unknown }>).map((d) => String(d.id)));
  const s = loaded.list.find((x) => x.staffDepartmentId != null && depts.has(String(x.staffDepartmentId)));
  return s ? { id: s.id, name: s.name } : null;
}

/** A line is maintenance spend when it is for a job, or on the Maintenance sub-department. */
export const isMaintenanceLine = (l: Pick<ReceiptLineRow, 'maintenance_issue_id' | 'sub_department_id'>, subId: string | null): boolean =>
  !!l.maintenance_issue_id || (subId != null && l.sub_department_id === subId);

export async function maintenanceSpend(sb: any, companyId: number, month: string): Promise<MaintenanceSpend> {
  const range = monthRange(month);
  if (!range) throw new Error('maintenance spend: month must be YYYY-MM');
  const last = new Date(Date.parse(`${range.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const [sub, found] = await Promise.all([
    maintenanceSub(sb, companyId),
    allRows<Receipt>((f, t) => sb.from('staff_receipts').select(COLS).eq('company_id', companyId)
      .gte('spend_date', range.from).lt('spend_date', range.to).order('id').range(f, t)),
  ]);
  const receipts = found.filter((r) => !LEFT_OUT.has(r.status));
  const lines = await linesOf(sb, receipts.map((r) => r.id));
  const picked = receipts.flatMap((r) => (lines.get(r.id) ?? []).filter((l) => isMaintenanceLine(l, sub?.id ?? null)).map((l) => ({ r, l })));

  const jobIds = [...new Set(picked.map(({ l }) => l.maintenance_issue_id).filter((x): x is string => !!x))];
  const [files, names, jobs] = await Promise.all([
    filesOf(sb, [...new Set(picked.map(({ r }) => r.id))]),
    staffNames(sb),
    inChunks<{ id: string; title: string; unit_id: string | null }>(jobIds, (part, f, t) =>
      sb.schema('public').from('conts_maintenance_jobs').select('id, title, unit_id').in('id', part).order('id').range(f, t)),
  ]);
  const jobOf = new Map(jobs.map((j) => [String(j.id), j]));
  /* A job's line names its unit; one handed in before that, or a job moved since, takes the job's own unit. */
  const unitOfLine = (l: ReceiptLineRow): string | null => l.unit_id ?? (l.maintenance_issue_id ? jobOf.get(l.maintenance_issue_id)?.unit_id ?? null : null);
  const unitIds = [...new Set(picked.map(({ l }) => unitOfLine(l)).filter((x): x is string => !!x))];
  const units = await inChunks<{ id: string; building: string; unit_number: string; unit_code: string | null }>(unitIds, (part, f, t) =>
    sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', part).order('id').range(f, t));
  /* The code the unit is shown by in Property OS ("A-12-01"), else the number it was imported with (0350). */
  const unitLabel = new Map(units.map((u) => [String(u.id), `${u.building} ${u.unit_code || u.unit_number}`]));

  const rows: SpendRow[] = picked
    .sort((a, b) => String(a.r.spend_date).localeCompare(String(b.r.spend_date)) || a.r.receipt_no.localeCompare(b.r.receipt_no) || a.l.sort - b.l.sort)
    .map(({ r, l }) => {
      const unitId = unitOfLine(l);
      return {
        receiptId: r.id, receiptNo: r.receipt_no, lineId: l.id, spendDate: String(r.spend_date).slice(0, 10),
        unitId, unitLabel: unitId ? unitLabel.get(unitId) ?? null : null,
        jobId: l.maintenance_issue_id, jobTitle: l.maintenance_issue_id ? jobOf.get(l.maintenance_issue_id)?.title ?? null : null,
        what: l.description?.trim() || r.note?.trim() || null, shop: r.vendor_name?.trim() || null,
        amountSen: Number(l.amount_sen), status: r.status, handedInBy: names.get(r.submitter_user_id) ?? '',
        files: (files.get(r.id) ?? []).map((f) => ({ id: f.id, fileName: f.file_name, mime: f.mime })),
      };
    });
  const sum = (xs: SpendRow[]) => ({ lines: xs.length, amountSen: xs.reduce((n, x) => n + x.amountSen, 0) });
  return {
    month, from: range.from, to: last, maintenance: sub?.name ?? null, rows,
    totals: { ...sum(rows), onJob: sum(rows.filter((x) => x.jobId)), noJob: sum(rows.filter((x) => !x.jobId)) },
  };
}

/** Behind the Ledger guard, as finance's petty cash receipts are (scm/index.ts: /accounting/*). */
export const maintenanceSpendHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const month = String(c.req.query('month') ?? '');
  if (!MONTH.test(month)) return c.json({ error: 'bad_month', message: 'month must be YYYY-MM.' }, 400);
  try { return c.json(await maintenanceSpend(c.get('supabase'), co.companyId, month)); }
  catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};
