// ----------------------------------------------------------------------------
// Conts only (not part of Houzs's code): Maintenance spend (chew, 4 Dec 2026): what staff spent on maintenance in a
// month, one row per receipt line. chew: "我想要一个list 可以看到maintenance task 时spend的价钱".
//
//   GET  /accounting/reports/maintenance-spend?month=YYYY-MM
//   POST /accounting/reports/maintenance-spend/lines/:lineId/job   { jobId }   put a no-job line on one of its unit's jobs
//
// The GET also lists the second kind, what finance paid itself on 650-0120, with Charge owner (finance-payments.ts).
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
//
// What the owner pays (chew, 4 Dec 2026: "点开job 就是放charge回owner多少"): a job's owner charge is set in the job, in
// Property OS (its quote or final amount, Who pays and billing date; Mark done writes the charge). Staff receipts for
// a job are the job's cost and are never charged to the owner again (finance, 29 Oct 2026). So a job's row shows what
// the job charges, read through public.conts_maintenance_jobs (0437), and the Job cell opens the job. A line with no job
// shows the owner recovery finance set on the claim in Petty cash (0363), if any.
//
// Choose job (chew, 4 Dec 2026: "就放在到时让他们选job"): a Maintenance line naming a unit but no job can be put on one
// of that unit's jobs (not a pass key job), so its cost joins the job and the owner is charged through the job. Refused
// while the claim's owner recovery covers that unit, so the owner is never charged twice for one line. Only the line's
// job changes: its account, sub-department, unit and amount stay, so nothing posted moves.
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { fieldChange, compactChanges, recordEntityAudit, type AuditActor } from '../scm/lib/entity-audit';
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { financePayments } from './finance-payments';
import { recoveriesOf } from './owner-recovery';
import { EDIT_KEY } from './petty-cash-routes';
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

/** A job as public.conts_maintenance_jobs gives it; the billing columns arrive with 0437. Money in sen. */
type JobRow = {
  id: string; title: string; unit_id: string | null; state: string;
  job_type?: string | null; reported_at?: string | null; ended_at?: string | null; resolved_at?: string | null;
  quoted_amount?: number | null; final_amount?: number | null; charge_to?: string | null; billing_date?: string | null;
  owner_charged?: number | string | null;
};
const JOB_COLS = 'id, title, unit_id, state';
const BILLING_COLS = `${JOB_COLS}, job_type, reported_at, ended_at, resolved_at, quoted_amount, final_amount, charge_to, billing_date, owner_charged`;
/** The most of a unit's jobs offered to choose from, newest first. */
export const CHOICES_PER_UNIT = 40;

/** Where a job stands, as Property OS shows it: Done (Mark done pressed; the charge is written), Repair finished, or open. */
export type JobStage = 'done' | 'repaired' | 'open';
export const stageOf = (j: Pick<JobRow, 'state' | 'ended_at'>): JobStage => (j.state === 'resolved' ? 'done' : j.ended_at ? 'repaired' : 'open');

/** What a job charges, as the job keeps it (0437). */
export type JobCharge = {
  stage: JobStage;
  /** Who pays: owner | the_conts | guest_deposit | warranty; null when the job does not say yet. */
  chargeTo: string | null;
  quoteSen: number | null;
  /** The amount Done was pressed with; null until Done. */
  finalSen: number | null;
  /** What the job put on the owner's statement; null when nothing (until Done, or another payer). */
  ownerChargedSen: number | null;
  /** The day the charge is dated on the owner's statement. */
  billingDate: string | null;
};
/** One of a unit's jobs a no-job line may be put on. */
export type JobChoice = { id: string; title: string; reportedOn: string | null; stage: JobStage };

export type SpendRow = {
  receiptId: string; receiptNo: string; lineId: string; spendDate: string;
  unitId: string | null; unitLabel: string | null; jobId: string | null; jobTitle: string | null;
  what: string | null; shop: string | null; amountSen: number; status: string; handedInBy: string;
  files: Array<{ id: string; fileName: string; mime: string }>;
  /** A job's row: what the job charges; null with no job, or before 0437. */
  jobCharge: JobCharge | null;
  /** A no-job row naming a unit: what that unit's owner pays back on the claim (Petty cash), and whether it is charged. */
  recovery: { amountSen: number; charged: boolean } | null;
  /** Whether the line can be put on a job here: no job, a unit, on Maintenance, and no owner recovery for the unit. */
  canChooseJob: boolean;
};
export type MaintenanceSpend = {
  month: string; from: string; to: string;
  /** The Maintenance sub-department's name; null when none is mapped, so only lines on a job are found. */
  maintenance: string | null;
  rows: SpendRow[];
  totals: { lines: number; amountSen: number; onJob: { lines: number; amountSen: number }; noJob: { lines: number; amountSen: number } };
  /** False before 0437: the jobs view has no billing yet, so no charge is shown and no job can be chosen. */
  jobBilling: boolean;
  /** For each unit of a row that can be put on a job, the unit's jobs, newest first (at most CHOICES_PER_UNIT). */
  choices: Record<string, JobChoice[]>;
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

/** Does the jobs view carry the job's billing (0437)? Before it, no charge is shown and no job can be chosen. */
async function jobBillingReady(sb: any): Promise<boolean> {
  const { error } = await sb.schema('public').from('conts_maintenance_jobs').select('owner_charged').limit(1);
  if (!error) return true;
  if ((error as { code?: string }).code === '42703') return false;
  throw new Error(`maintenance spend: jobs: ${(error as { message?: string }).message ?? 'failed'}`);
}

const senOrNull = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));
/** The day in Malaysia a job was reported (reported_at is an ISO time). */
const dayOf = (v: string | null | undefined): string | null => {
  if (!v) return null;
  const t = Date.parse(String(v));
  return Number.isNaN(t) ? String(v).slice(0, 10) : new Date(t + 8 * 3_600_000).toISOString().slice(0, 10);
};
const chargeOf = (j: JobRow): JobCharge => {
  const charged = senOrNull(j.owner_charged);
  return {
    stage: stageOf(j), chargeTo: j.charge_to ?? null, quoteSen: senOrNull(j.quoted_amount), finalSen: senOrNull(j.final_amount),
    ownerChargedSen: charged ? charged : null, billingDate: j.billing_date ? String(j.billing_date).slice(0, 10) : null,
  };
};

/** A line is maintenance spend when it is for a job, or on the Maintenance sub-department. */
export const isMaintenanceLine = (l: Pick<ReceiptLineRow, 'maintenance_issue_id' | 'sub_department_id'>, subId: string | null): boolean =>
  !!l.maintenance_issue_id || (subId != null && l.sub_department_id === subId);

export async function maintenanceSpend(sb: any, companyId: number, month: string): Promise<MaintenanceSpend> {
  const range = monthRange(month);
  if (!range) throw new Error('maintenance spend: month must be YYYY-MM');
  const last = new Date(Date.parse(`${range.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const [sub, found, billing] = await Promise.all([
    maintenanceSub(sb, companyId),
    allRows<Receipt>((f, t) => sb.from('staff_receipts').select(COLS).eq('company_id', companyId)
      .gte('spend_date', range.from).lt('spend_date', range.to).order('id').range(f, t)),
    jobBillingReady(sb),
  ]);
  const receipts = found.filter((r) => !LEFT_OUT.has(r.status));
  const lines = await linesOf(sb, receipts.map((r) => r.id));
  const picked = receipts.flatMap((r) => (lines.get(r.id) ?? []).filter((l) => isMaintenanceLine(l, sub?.id ?? null)).map((l) => ({ r, l })));

  const jobIds = [...new Set(picked.map(({ l }) => l.maintenance_issue_id).filter((x): x is string => !!x))];
  const receiptIds = [...new Set(picked.map(({ r }) => r.id))];
  const [files, names, jobs, recoveries] = await Promise.all([
    filesOf(sb, receiptIds),
    staffNames(sb),
    inChunks<JobRow>(jobIds, (part, f, t) =>
      sb.schema('public').from('conts_maintenance_jobs').select(billing ? BILLING_COLS : JOB_COLS).in('id', part).order('id').range(f, t)),
    recoveriesOf(sb, receiptIds, 'receipt'),
  ]);
  const jobOf = new Map(jobs.map((j) => [String(j.id), j]));
  /* A job's line names its unit; one handed in before that, or a job moved since, takes the job's own unit. */
  const unitOfLine = (l: ReceiptLineRow): string | null => l.unit_id ?? (l.maintenance_issue_id ? jobOf.get(l.maintenance_issue_id)?.unit_id ?? null : null);
  const unitIds = [...new Set(picked.map(({ l }) => unitOfLine(l)).filter((x): x is string => !!x))];
  const units = await inChunks<{ id: string; building: string; unit_number: string; unit_code: string | null }>(unitIds, (part, f, t) =>
    sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', part).order('id').range(f, t));
  /* The code the unit is shown by in Property OS ("A-12-01"), else the number it was imported with (0350). */
  const unitLabel = new Map(units.map((u) => [String(u.id), `${u.building} ${u.unit_code || u.unit_number}`]));
  const recoveryOf = (receiptId: string, unitId: string | null) =>
    unitId ? (recoveries.get(receiptId) ?? []).find((x) => x.unitId === unitId) ?? null : null;

  const rows: SpendRow[] = picked
    .sort((a, b) => String(a.r.spend_date).localeCompare(String(b.r.spend_date)) || a.r.receipt_no.localeCompare(b.r.receipt_no) || a.l.sort - b.l.sort)
    .map(({ r, l }) => {
      const unitId = unitOfLine(l);
      const job = l.maintenance_issue_id ? jobOf.get(l.maintenance_issue_id) : undefined;
      const rec = l.maintenance_issue_id ? null : recoveryOf(r.id, unitId);
      return {
        receiptId: r.id, receiptNo: r.receipt_no, lineId: l.id, spendDate: String(r.spend_date).slice(0, 10),
        unitId, unitLabel: unitId ? unitLabel.get(unitId) ?? null : null,
        jobId: l.maintenance_issue_id, jobTitle: job?.title ?? null,
        what: l.description?.trim() || r.note?.trim() || null, shop: r.vendor_name?.trim() || null,
        amountSen: Number(l.amount_sen), status: r.status, handedInBy: names.get(r.submitter_user_id) ?? '',
        files: (files.get(r.id) ?? []).map((f) => ({ id: f.id, fileName: f.file_name, mime: f.mime })),
        jobCharge: job && billing ? chargeOf(job) : null,
        recovery: rec ? { amountSen: rec.amountSen, charged: rec.charged } : null,
        canChooseJob: billing && !l.maintenance_issue_id && !!l.unit_id && sub != null && l.sub_department_id === sub.id && !rec,
      };
    });

  /* The jobs of each unit a line can be put on: never a pass key job (a card handover, with no repair to cost). */
  const chooseUnits = [...new Set(rows.filter((x) => x.canChooseJob).map((x) => x.unitId as string))];
  const choiceRows = await inChunks<JobRow>(chooseUnits, (part, f, t) =>
    sb.schema('public').from('conts_maintenance_jobs').select(BILLING_COLS).in('unit_id', part).neq('job_type', 'pass_key')
      .order('reported_at', { ascending: false }).order('id').range(f, t));
  const choices: Record<string, JobChoice[]> = {};
  for (const j of choiceRows.sort((a, b) => String(b.reported_at ?? '').localeCompare(String(a.reported_at ?? '')) || String(a.id).localeCompare(String(b.id)))) {
    const u = String(j.unit_id);
    const list = (choices[u] ??= []);
    if (list.length < CHOICES_PER_UNIT) list.push({ id: String(j.id), title: j.title, reportedOn: dayOf(j.reported_at), stage: stageOf(j) });
  }

  const sum = (xs: SpendRow[]) => ({ lines: xs.length, amountSen: xs.reduce((n, x) => n + x.amountSen, 0) });
  return {
    month, from: range.from, to: last, maintenance: sub?.name ?? null, rows,
    totals: { ...sum(rows), onJob: sum(rows.filter((x) => x.jobId)), noJob: sum(rows.filter((x) => !x.jobId)) },
    jobBilling: billing, choices,
  };
}

/** Behind the Ledger guard, as finance's petty cash receipts are (scm/index.ts: /accounting/*). Choosing a job, and
 *  Charge owner on finance's payments, are Petty cash's edit (EDIT_KEY), as setting what an owner pays back on a claim is. */
export const maintenanceSpendHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const month = String(c.req.query('month') ?? '');
  if (!MONTH.test(month)) return c.json({ error: 'bad_month', message: 'month must be YYYY-MM.' }, 400);
  try {
    const sb = c.get('supabase');
    /* The second kind, what finance paid itself on 650-0120, with Charge owner (finance-payments.ts). */
    const [spend, finance] = await Promise.all([maintenanceSpend(sb, co.companyId, month), financePayments(sb, co.companyId, month)]);
    const mayEdit = hasHouzsPerm(c, EDIT_KEY);
    return c.json({ ...spend, finance, mayChooseJob: mayEdit, mayChargeOwner: mayEdit });
  } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};

type ChooseResult = { ok: true; lineId: string; jobId: string; jobTitle: string } | { ok: false; status: 404 | 409 | 422; error: string; message: string };
const refuse = (status: 404 | 409 | 422, error: string, message: string): ChooseResult => ({ ok: false, status, error, message });

/** Put a no-job Maintenance line on one of its unit's jobs. Only the line's job changes; see the header. */
export async function chooseJob(sb: any, companyId: number, lineId: string, jobId: string, actor?: AuditActor): Promise<ChooseResult> {
  const { data: line, error: le } = await sb.from('staff_receipt_lines')
    .select('id, receipt_id, unit_id, maintenance_issue_id, sub_department_id, description').eq('id', lineId).maybeSingle();
  if (le) throw new Error(`choose job: line: ${(le as { message?: string }).message ?? 'failed'}`);
  if (!line) return refuse(404, 'not_found', 'That receipt line is no longer there. Reload the list.');
  const { data: receipt, error: re } = await sb.from('staff_receipts').select('id, receipt_no, status')
    .eq('id', line.receipt_id).eq('company_id', companyId).maybeSingle();
  if (re) throw new Error(`choose job: receipt: ${(re as { message?: string }).message ?? 'failed'}`);
  if (!receipt) return refuse(404, 'not_found', 'That receipt line is no longer there. Reload the list.');
  if (LEFT_OUT.has(receipt.status)) return refuse(409, 'left_out', `${receipt.receipt_no} was ${receipt.status === 'REJECTED' ? 'rejected' : 'replaced'}, so it is not a maintenance cost.`);
  if (line.maintenance_issue_id) return refuse(409, 'has_job', `This line of ${receipt.receipt_no} is already on a job. Reload the list.`);
  if (!line.unit_id) return refuse(409, 'no_unit', `This line of ${receipt.receipt_no} names no unit, so it has no jobs to choose from.`);
  const sub = await maintenanceSub(sb, companyId);
  if (!sub || line.sub_department_id !== sub.id) return refuse(409, 'not_maintenance', `This line of ${receipt.receipt_no} is not on Maintenance.`);
  if (!(await jobBillingReady(sb))) return refuse(409, 'not_ready', 'Jobs cannot be chosen here yet: the database update for it is not in. Try again later.');
  /* The claim's owner recovery for this unit already charges the owner for the line: on a job too, the job's charge
     would be a second one (owner-recovery.ts: a job's line never carries a recovery). */
  if ((await recoveriesOf(sb, [receipt.id], 'receipt')).get(receipt.id)?.some((x) => x.unitId === line.unit_id)) {
    return refuse(409, 'owner_pays_back', `On ${receipt.receipt_no}, the owner already pays this unit's part back (Petty cash). Clear that first, so the owner is not charged twice.`);
  }
  const { data: job, error: je } = await sb.schema('public').from('conts_maintenance_jobs').select(BILLING_COLS).eq('id', jobId).maybeSingle();
  if (je) throw new Error(`choose job: job: ${(je as { message?: string }).message ?? 'failed'}`);
  if (!job) return refuse(404, 'job_not_found', 'That job is no longer there. Reload the list.');
  if (job.unit_id !== line.unit_id) return refuse(422, 'other_unit', 'Choose one of this unit\'s jobs.');
  if (job.job_type === 'pass_key') return refuse(422, 'pass_key', 'A pass key job is a card handover, not a repair: choose the repair job.');
  /* Only while the line still has no job: two people choosing at once, the second is told, not overwritten. */
  const { data: done, error: ue } = await sb.from('staff_receipt_lines').update({ maintenance_issue_id: String(job.id) })
    .eq('id', line.id).is('maintenance_issue_id', null).select('id');
  if (ue) throw new Error(`choose job: save: ${(ue as { message?: string }).message ?? 'failed'}`);
  if (!done || (done as unknown[]).length === 0) return refuse(409, 'has_job', `This line of ${receipt.receipt_no} is already on a job. Reload the list.`);
  /* Who put the line on which job (best effort: the line has changed either way). */
  await recordEntityAudit(sb, {
    entityType: 'STAFF_RECEIPT', entityId: String(receipt.id), entityDocNo: receipt.receipt_no, action: 'UPDATE', companyId, actor,
    fieldChanges: compactChanges([fieldChange('line_job', null, job.title)]),
    note: `Maintenance spend: line ${line.id}${line.description ? ` (${String(line.description).slice(0, 80)})` : ''} put on job ${job.id}.`,
  });
  return { ok: true, lineId: String(line.id), jobId: String(job.id), jobTitle: job.title };
}

export const chooseJobHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const lineId = String(c.req.param('lineId') ?? '');
  let body: Record<string, unknown> | null = null;
  try { body = await c.req.json(); } catch { body = null; }
  const jobId = typeof body?.jobId === 'string' ? body.jobId.trim() : '';
  if (!lineId || lineId.length > 80 || !jobId || jobId.length > 80) return c.json({ error: 'validation', message: 'Choose a job.' }, 422);
  try {
    const r = await chooseJob(c.get('supabase'), co.companyId, lineId, jobId, c.get('houzsUser') as AuditActor | undefined);
    return r.ok ? c.json(r) : c.json({ error: r.error, message: r.message }, r.status);
  } catch (e) { return c.json({ error: 'save_failed', reason: (e as Error).message }, 500); }
};
