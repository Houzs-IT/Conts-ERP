// The store review copy's data (scripts/review-setup.mjs). All invented: no name, address, phone number or amount
// here belongs to anyone. Dates are counted from the day it is built, so the screens stay populated for months;
// build it again before a store submission.
import { webcrypto } from 'node:crypto';

export const OFFICE = { id: 'review-login-office', email: 'store.reviewer@theconts.com', name: 'Store Reviewer' };
export const CLEANER = { id: 'review-login-cleaner', employeeId: 'EMP-9001', name: 'Demo Cleaner', email: 'review-cleaner@no-email.invalid' };
export const TECHNICIAN = { id: 'review-login-technician', employeeId: 'EMP-9002', name: 'Demo Technician', email: 'review-technician@no-email.invalid' };
/** A stored value no password or PIN matches: the account cannot be signed in to until the owner sets one. */
export const NOT_SET = 'not-set';

/** The form functions/_lib/auth.ts hashPassword writes (six rounds of PBKDF2-SHA256). */
export async function hashSecret(value) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  let material = new TextEncoder().encode(value);
  for (let i = 0; i < 6; i++) {
    const key = await webcrypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits']);
    material = new Uint8Array(await webcrypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256));
  }
  return `pbkdf2$6x100000$${Buffer.from(salt).toString('hex')}$${Buffer.from(material).toString('hex')}`;
}

const DEPARTMENTS = [
  ['management', 'Management', 'management', 'both', 'Director'],
  ['operations', 'Operations', 'staff', 'conts', 'Operations Staff'],
  ['cleaning', 'Cleaning', 'cleaning', 'conts', 'Staff'],
  ['maintenance', 'Maintenance', 'maintenance', 'conts', 'Staff'],
];
const PROPERTIES = [
  ['rv-prop-1', 'Sample Heights', '1 Example Road', 'Kuala Lumpur', 'Wilayah Persekutuan'],
  ['rv-prop-2', 'Placeholder Residences', '2 Sample Street', 'Petaling Jaya', 'Selangor'],
];
const OWNERS = [['rv-owner-1', 'Example Owner One'], ['rv-owner-2', 'Example Owner Two'], ['rv-owner-3', 'Example Owner Three']];
const GUESTS = ['Sam Placeholder', 'Robin Example', 'Alex Sample', 'Casey Demo', 'Jordan Testcase', 'Taylor Specimen', 'Morgan Mockup', 'Riley Fictional'];
const CHANNELS = ['airbnb', 'booking_com', 'agoda', 'direct'];

/* The places, owners, units and repairs of the sample data. The copy of the engine holds the same ones
   (scripts/review-engine/seed.mjs): a bill or a receipt names them by id, and the engine refuses one it does not hold. */
export const demoProperties = (stamp) => PROPERTIES.map(([id, name, address_line, city, state]) => ({ id, name, address_line, city, state, ...stamp }));
export const demoOwners = (stamp) => OWNERS.map(([id, name], i) => ({ id, display_name: name, legal_name: name, email: `owner${i + 1}@example.com`, phone: '+60 10-000 0000', default_management_fee_pct: 20, ...stamp }));
export const demoUnits = (stamp) => Array.from({ length: 8 }, (_, i) => ({
  id: `rv-unit-${i + 1}`, property_id: PROPERTIES[i % 2][0], owner_id: OWNERS[i % 3][0], unit_number: `${i % 2 ? 'B' : 'A'}-${10 + i}-0${(i % 4) + 1}`,
  unit_code: null, bedrooms: 1 + (i % 3), bathrooms: 1 + (i % 2), max_guests: 2 + 2 * (i % 3), readiness: ['ready', 'occupied', 'dirty', 'ready'][i % 4],
  base_rate: 18000 + 3000 * (i % 4), is_listed: 1, ...stamp,
}));
/** `mine`: given to the demo technician. */
export const DEMO_REPAIRS = [
  { n: 1, unit: 'rv-unit-1', title: 'Kitchen tap is dripping', category: 'plumbing', state: 'assigned', mine: true, kind: 'rv-kind-defect' },
  { n: 2, unit: 'rv-unit-2', title: 'Bedroom air conditioner is not cold', category: 'aircon', state: 'assigned', mine: true, kind: 'rv-kind-defect' },
  { n: 3, unit: 'rv-unit-3', title: 'Balcony light does not switch on', category: 'electrical', state: 'open', mine: false, kind: null },
  { n: 4, unit: 'rv-unit-4', title: 'Wardrobe door hinge is loose', category: 'furniture', state: 'resolved', mine: true, kind: 'rv-kind-small' },
];

const day = (today, n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** The cleaner's payslip for the month before `today`, paid: what the Pay screen shows and saves as a PDF. A full month,
 *  every working day worked, at the default pay rules (functions/_lib/payrollCalc.ts; the test recomputes it). */
export function demoPayslip(today) {
  const period = day(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  let workingDays = 0;
  for (let d = `${period}-01`; d.startsWith(period); d = day(d, 1)) if (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) workingDays++;
  const now = `${today}T00:00:00.000Z`;
  return {
    id: 'rv-payslip-1', employee_id: 'rv-employee-1', period, status: 'paid', employee_name: CLEANER.name, employee_no: CLEANER.employeeId,
    pay_basis: 'monthly', payment_method: 'cash', bank_name: null, bank_account: null,
    basic_salary_sen: 180000, day_rate_sen: 6923, hour_rate_sen: 865, working_days: workingDays, days_worked: workingDays,
    paid_leave_days: 0, absent_days: 0, absence_deduction_sen: 0, ot_hours: 0, ot_sen: 0, sunday_hours: 0, sunday_sen: 0,
    holiday_hours: 0, holiday_sen: 0, late_short_hours: 0, late_short_sen: 0, allowance_sen: 0, gross_sen: 180000,
    epf_employee_sen: 19800, epf_employer_sen: 23400, socso_employee_sen: 745, socso_employer_sen: 2615,
    eis_employee_sen: 390, eis_employer_sen: 390, pcb_sen: 0, pcb_status: 'DISABLED',
    pcb_note: 'Not registered for PCB — no tax is withheld for this employee.', advance_sen: 0, penalty_sen: 0,
    total_deductions_sen: 20935, net_sen: 159065, rules: '{}',
    generated_by: OFFICE.id, generated_at: now, approved_by: OFFICE.id, approved_at: now, paid_by: OFFICE.id, paid_at: now,
    created_at: now, updated_at: now,
  };
}

/** Attendance from the first of last month to yesterday (not Sundays, nor the day of leave) and one approved leave each, so Clock, Me and
 *  this month's pay estimate of the field sign-ins have something true to show. */
async function fieldData(tx, today, now) {
  const first = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) - 864e5).toISOString().slice(0, 7) + '-01';
  const punches = [], leaves = [];
  const sunday = (on) => new Date(`${on}T00:00:00Z`).getUTCDay() === 0;
  // A working day a little back, so the leave shows as asked for this year and no punch sits on it.
  let away = day(today, -9);
  if (sunday(away)) away = day(away, -1);
  // In the first days of January that is last year, which Me does not list: take a day just ahead instead.
  if (away.slice(0, 4) !== today.slice(0, 4)) away = day(today, 5);
  for (const employee of ['rv-employee-1', 'rv-employee-2']) {
    for (let on = first; on < today; on = day(on, 1)) {
      if (sunday(on) || on === away) continue;
      punches.push({ id: `rv-punch-${employee}-${on}`, employee_id: employee, work_date: on, clock_in_at: `${on}T01:00:00.000Z`, clock_out_at: `${on}T09:00:00.000Z`, created_at: now, updated_at: now });
    }
    leaves.push({ id: `rv-leave-${employee}`, employee_id: employee, type: 'annual', start_date: away, end_date: away, days: 1, reason: 'Sample family day',
      status: 'approved', decided_at: now, created_at: now, updated_at: now });
  }
  await tx`insert into ${tx('attendance')} ${tx(punches)}`;
  await tx`insert into ${tx('leaves')} ${tx(leaves)}`;
}

/** A few invented records for the office screens that would otherwise open empty. */
async function officeExtras(tx, today, now) {
  const insert = async (table, rows) => tx`insert into ${tx(table)} ${tx(rows)}`;
  const stamp = { created_at: now, updated_at: now };
  await insert('user_notifications', [[OFFICE, 'Sample notice: a repair was reported', '/operations/maintenance'], [CLEANER, 'Sample notice: a cleaning job is yours', '/portal'],
    [TECHNICIAN, 'Sample notice: a repair is yours', '/portal']].map(([who, title, link], i) => ({ id: `rv-notice-${i + 1}`, user_id: who.id, kind: 'sample', title, body: 'Invented for the store review.', link, created_at: now })));
  await insert('service_items', [['rv-item-1', 'SAMPLE-LINEN', 'Sample linen change', 'cleaning', 'laundry', 3000], ['rv-item-2', 'SAMPLE-AIRCON', 'Sample aircon service', 'maintenance', 'aircon', 12000]]
    .map(([id, code, name, domain, category, default_price]) => ({ id, code, name, domain, category, unit_label: 'per visit', default_price, active: 1, ...stamp })));
  // The second price of the first item starts later, so Scheduled changes lists it.
  await insert('service_item_prices', [['rv-price-1', 'rv-item-1', day(today, -60), 3000, 2000], ['rv-price-2', 'rv-item-1', day(today, 30), 3200, 2100], ['rv-price-3', 'rv-item-2', day(today, -60), 12000, 9000]]
    .map(([id, item_id, effective_from, owner_price, internal_cost]) => ({ id, item_id, effective_from, owner_price, internal_cost, created_at: now })));
  await insert('agreement_templates', [{ id: 'rv-agreement-1', version: 1, title: 'Sample management agreement', created_at: now,
    body: 'This sample agreement is between {{company_name}} and {{owner_name}} for unit {{unit_address}}. It starts on {{start_date}}. Invented for the store review.' }]);
  await insert('unit_lettings', [{ id: 'rv-letting-1', unit_id: 'rv-unit-7', status: 'rented', tenant_name: 'Sample Tenant', tenant_phone: '+60 10-000 0000', starts_on: day(today, -300), ends_on: day(today, 60), monthly_rent: 250000, agent_fee: 250000, ...stamp }]);
  await insert('owner_adjustments', [{ id: 'rv-adjustment-1', owner_id: 'rv-owner-2', unit_id: 'rv-unit-2', kind: 'charge', amount: 3500, description: 'Sample deduction: replacement key card', occurred_on: today, state: 'open', source: 'manual', ...stamp }]);
}

/** The job list a technician picks from, invented (the copy takes the real list's structure, not its rows). No kind
 *  with a helper: the copy has one technician. */
const JOB_KINDS = [
  ['rv-kind-door', 'open_door', 'keys', 'Open door', {}, 2500, 1000],
  ['rv-kind-defect', 'defect_check', 'check', 'Defect check', { asks_outsource: 1 }, 4000, 1500],
  ['rv-kind-check', 'check_item', 'check', 'Check item', { asks_outsource: 1, needs_check_target: 1 }, 4000, 1500],
  ['rv-kind-small', 'small_item', 'delivery', 'Small item', {}, 3000, 1200],
  ['rv-kind-other', 'other', 'other', 'Other (type it)', { needs_free_text: 1 }, 3000, 1200],
  ['rv-kind-pest', 'pest_control', 'other', 'Pest control', { direct_outsource: 1 }, 12000, null],
];

async function jobList(tx, today, now) {
  await tx`insert into ${tx('maintenance_task_types')} ${tx(JOB_KINDS.map(([id, code, category, name, flags], i) => ({
    id, code, category, name, asks_outsource: 0, needs_check_target: 0, needs_free_text: 0, direct_outsource: 0, with_helper: 0, ...flags,
    sort_order: (i + 1) * 10, active: 1, created_at: now, updated_at: now })))}`;
  await tx`insert into ${tx('maintenance_task_prices')} ${tx(JOB_KINDS.map(([type_id, , , , , dept_charge, tech_pay]) => ({
    type_id, effective_from: day(today, -365), dept_charge, tech_pay, created_at: now })))}`;
}

/** The built-in lists a form chooses from (the migrations' own starting values): without them the copy refuses a layout
 *  and offers no bed size, contract type or bank. */
async function builtInLists(tx, now) {
  const insert = async (table, rows) => tx`insert into ${tx(table)} ${tx(rows)}`;
  const named = (key, list) => list.map(([k, label], i) => ({ [key]: k, label, sort_order: (i + 1) * 10, created_at: now, updated_at: now }));
  await insert('unit_layout_types', named('key', [['studio', 'Studio'], ['1_bedroom', '1 bedroom'], ['2_bedroom', '2 bedroom'], ['3_bedroom', '3 bedroom'],
    ['4_plus_bedroom', '4+ bedroom'], ['duplex', 'Duplex'], ['dual_key', 'Dual key'], ['penthouse', 'Penthouse'], ['other', 'Other']]));
  await insert('unit_bed_sizes', named('key', [['king', 'King'], ['queen', 'Queen'], ['super_single', 'Super single'], ['single', 'Single'],
    ['sofa_bed', 'Sofa bed'], ['single_floor_mattress', 'Single floor mattress'], ['double_decker', 'Double decker']]));
  await insert('contract_types', [['PS', 'Airbnb profit sharing', 'management'], ['PS GRR', 'Profit sharing with monthly GRR', 'management_guarantee'],
    ['LT', 'Airbnb long term', 'long_term'], ['PS YGRR', 'Profit sharing with yearly GRR', 'management_yearly_guarantee'], ['RTR', 'Rent to rent', 'master_lease']]
    .map(([code, label, revenue_model], i) => ({ code, label, revenue_model, is_default_for_model: true, sort_order: (i + 1) * 10, created_at: now, updated_at: now })));
  await insert('banks', [['MBBE', 'Maybank'], ['PBBB', 'Public Bank'], ['CIBB', 'CIMB'], ['RHBB', 'RHB']].map(([code, name], i) => ({ code, name, sort_order: (i + 1) * 10, created_at: now, updated_at: now })));
}

/** Invented claims, meeting rooms, a meeting and IT requests, so those screens open with something on them
 *  (functions/_lib/reviewStore.ts). */
async function standInData(tx, today, now) {
  const rows = [];
  const row = (kind, id, owner, data) => rows.push([kind, id, owner, JSON.stringify(data)]);
  const line = (department, amountSen, description) => ({ department, unitId: null, maintenanceIssueId: null, projectId: null, accountCode: null, amountSen, description });
  [[OFFICE, 'shared', 1], [CLEANER, 'shared', 2], [TECHNICIAN, 'rental', 3]].forEach(([who, department, n]) => {
    row('claim-receipt', `rv-receipt-${n}`, who.id, {
      id: `rv-receipt-${n}`, receiptNo: `SAMPLE-R-000${n}`, submitterName: who.name, floatId: who === OFFICE ? null : `rv-float-${who.id}`, spendDate: today, amountSen: 1850 + n * 100,
      vendorName: 'Sample Hardware', note: null, status: 'CHECKED', rejectReason: null, files: [],
      lines: [{ ...line(department, 1850 + n * 100, 'Sample supplies'), ...(who === TECHNICIAN ? { maintenanceIssueId: 'rv-repair-1', targetLabel: 'Kitchen tap is dripping' } : {}) }],
    });
    row('it-ticket', `RVW-${n}`, who.id, {
      code: `RVW-${n}`, type: 'bug', priority: 'medium', status: 'waiting_reporter', title: 'Sample request: a screen is slow', description: 'Invented for the store review.',
      page_url: null, assignee_name: 'Sample Developer', created_at: now, updated_at: now, unread: false,
      events: [{ id: n, kind: 'comment', author_kind: 'developer', author_name: 'Sample Developer', body: 'Sample reply: which screen was it?', from_value: null, to_value: null, created_at: now, attachments: [] }],
    });
  });
  row('claim-request', 'rv-request-1', OFFICE.id, {
    id: 'rv-request-1', requestNo: 'SAMPLE-PR-0001', type: 'PAYMENT', payeeName: 'Sample Hardware Supplies', amountSen: 42000, status: 'SUBMITTED', reason: null, createdAt: now,
    wantedOn: null, note: null, lines: [line('shared', 42000, 'Sample order')], files: [], vouchers: [], requesterName: OFFICE.name,
  });
  [['Sample Meeting Room', 'Level 1', 8, '#2563eb'], ['Placeholder Room', 'Level 2', 4, '#16a34a']].forEach(([name, floor, seats, color], i) => {
    row('meeting-room', String(i + 1), null, { id: i + 1, name, location: 'Sample office', floor, seats, equipment: ['Screen'], open_days: [1, 2, 3, 4, 5], open_from: 9, open_to: 18, color,
      buffer_min: 0, max_hours: 4, advance_days: 90, active: true, closures: [] });
  });
  row('meeting', '1', OFFICE.id, {
    id: 1, title: 'Sample weekly review', start: `${day(today, 1)}T02:00:00.000Z`, end: `${day(today, 1)}T03:00:00.000Z`, roomId: 1, organizer: OFFICE.id, bookedBy: OFFICE.id, attendees: ['rv-person-1'],
    notes: null, video: { type: 'none', url: '' }, reminders: null, status: 'scheduled', startedAt: null, endedAt: null, seriesId: null, createdIn: 'Conts', linkId: null, guest: null,
    guestEmails: [], history: [{ at: now, who: OFFICE.id, text: 'booked' }], files: [],
  });
  row('meeting', '2', OFFICE.id, {
    id: 2, title: 'Sample handover briefing', start: `${today}T02:00:00.000Z`, end: `${today}T03:00:00.000Z`, roomId: 1, organizer: OFFICE.id, bookedBy: OFFICE.id, attendees: ['rv-person-2'],
    notes: null, video: { type: 'none', url: '' }, reminders: null, status: 'scheduled', startedAt: null, endedAt: null, seriesId: null, createdIn: 'Conts', linkId: null, guest: null,
    guestEmails: [], history: [{ at: now, who: OFFICE.id, text: 'booked' }], files: [],
  });
  for (const [kind, id, owner, data] of rows) await tx`insert into stand_in (kind, id, owner_id, data) values (${kind}, ${id}, ${owner}, ${data}::text::jsonb)`;
}

/** The figures that come from the company's books, which the copy cannot reach (its stand-ins answer nothing, see
 *  review-clone.mjs): invented ones, so those screens are not blank. */
async function bookFigures(tx) {
  await tx.unsafe(`create or replace function review.owners_owed(p_month text)
    returns table (kind text, invoice_no text, statement_id text, unit_id text, amount_sen bigint, voucher_no text, paid_on date, posted boolean) language sql stable as $f$
    select 'PS'::text, 'SAMPLE-INV-' || n, null::text, 'rv-unit-' || n, (n * 41500)::bigint, case when n = 1 then 'SAMPLE-PV-1' end, case when n = 1 then current_date end, n = 1
      from generate_series(1, 3) n where p_month < to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM') $f$`);
  await tx.unsafe(`create or replace function review.ledger_unit_rent(p_from date, p_to date)
    returns table (unit_id text, entry_date date, doc_no text, amount_sen bigint) language sql stable as $f$
    select 'rv-unit-' || n, m::date, 'SAMPLE-RENT-' || n, (180000 + n * 1000)::bigint
      from generate_series(7, 8) n, generate_series(date_trunc('month', p_from)::date, p_to - 1, interval '1 month') m where m >= p_from and m <= current_date $f$`);
  await tx.unsafe(`create or replace function review.utility_payment_requests()
    returns table (id text, request_no text, status text, amount_sen bigint, created_at timestamptz, reason text, decided_by text) language sql stable as $f$
    select s.id, s.data ->> 'requestNo', s.data ->> 'status', (s.data ->> 'amountSen')::bigint, s.created_at, s.data ->> 'reason', s.data ->> 'decidedBy'
      from stand_in s where s.kind = 'utility-request' $f$`);
  // What was bought for a repair job, from the copy's own receipts.
  await tx.unsafe('drop view if exists review.staff_receipt_job_lines');
  await tx.unsafe(`create view review.staff_receipt_job_lines as
    select l ->> 'maintenanceIssueId' as maintenance_issue_id, s.data ->> 'receiptNo' as receipt_no, s.data ->> 'status' as status,
        (l ->> 'amountSen')::bigint as amount_sen, (s.data ->> 'spendDate')::date as spend_date
      from review.stand_in s cross join lateral jsonb_array_elements(s.data -> 'lines') l
     where s.kind = 'claim-receipt' and l ->> 'maintenanceIssueId' is not null and s.data ->> 'status' not in ('REPLACED', 'REJECTED')`);
}

/** Fills the empty copy. `hashes`: { office, cleaner, technician }, each a stored password form or NOT_SET. */
export async function seed(tx, hashes, today, { future = 150, past = 45 } = {}) {
  await tx.unsafe('set local search_path = review');
  const now = new Date().toISOString();
  const insert = async (table, rows) => { if (rows.length) await tx`insert into ${tx(table)} ${tx(rows)}`; };
  const stamp = { created_at: now, updated_at: now };

  await builtInLists(tx, now);
  await insert('departments', DEPARTMENTS.map(([key, name, kind, side], i) => ({ id: `rv-dept-${key}`, name, kind, side, sort: (i + 1) * 10 })));
  await insert('positions', DEPARTMENTS.map(([key, , , , position], i) => ({ id: `rv-pos-${key}`, department_id: `rv-dept-${key}`, name: position, sort: (i + 1) * 10 })));

  const account = (who, role, dept, hash, extra = {}) => ({
    id: who.id, email: who.email, full_name: who.name, password_hash: hash, role, must_change_password: 0, locale: 'en-MY', is_active: 1,
    department_id: `rv-dept-${dept}`, position_id: `rv-pos-${dept}`, department: DEPARTMENTS.find((d) => d[0] === dept)[1],
    position: DEPARTMENTS.find((d) => d[0] === dept)[4], side: DEPARTMENTS.find((d) => d[0] === dept)[3], employee_id: null, ...stamp, ...extra,
  });
  await insert('users', [
    account(OFFICE, 'management', 'management', hashes.office, { side: 'conts' }),
    account(CLEANER, 'housekeeper', 'cleaning', hashes.cleaner, { employee_id: CLEANER.employeeId }),
    account(TECHNICIAN, 'technician', 'maintenance', hashes.technician, { employee_id: TECHNICIAN.employeeId }),
  ]);
  await insert('cleaners', [{ id: 'rv-cleaner-1', full_name: CLEANER.name, employment_type: 'internal', user_id: CLEANER.id, is_active: 1, ...stamp }]);
  await insert('technicians', [{ id: 'rv-technician-1', full_name: TECHNICIAN.name, employment_type: 'internal', user_id: TECHNICIAN.id, is_active: 1, ...stamp }]);
  const employee = { status: 'active', join_date: day(today, -400), pay_basis: 'monthly', basic_salary_sen: 180000,
    payment_method: 'cash', epf_enabled: 1, socso_enabled: 1, eis_enabled: 1, ...stamp };
  await insert('employees', [
    { id: 'rv-employee-1', cleaner_id: 'rv-cleaner-1', technician_id: null, ...employee },
    { id: 'rv-employee-2', cleaner_id: null, technician_id: 'rv-technician-1', ...employee },
  ]);
  await insert('payslips', [demoPayslip(today)]);

  await insert('settings', [
    ['company.legalName', 'Demo Stays Sdn Bhd'], ['company.address', '1 Example Road, Kuala Lumpur'], ['company.supportEmail', 'support@example.com'],
    ['company.supportPhone', '+60 10-000 0000'], ['ops.check_in', '15:00'], ['ops.check_out', '11:00'],
  ].map(([key, value]) => ({ key, value, updated_at: now })));

  await insert('properties', demoProperties(stamp));
  await insert('owners', demoOwners(stamp));
  const units = demoUnits(stamp);
  await insert('units', units);
  await insert('owner_contracts', units.map((u, i) => ({ id: `rv-contract-${i + 1}`, owner_id: u.owner_id, unit_id: u.id, management_fee_pct: 20, starts_on: day(today, -300), model: 'management', revenue_model: 'management', created_at: now })));
  // The owner statement reads a unit's terms through this link.
  await tx.unsafe(`update units set contract_id = replace(id, 'rv-unit-', 'rv-contract-')`);
  await insert('access_credentials', units.map((u, i) => ({ id: `rv-access-${i + 1}`, unit_id: u.id, kind: 'door_code', label: 'Front door', secret: '', instruction: 'Sample instruction: ask reception for the card.', updated_at: now })));
  await insert('guests', GUESTS.map((name, i) => ({ id: `rv-guest-${i + 1}`, full_name: name, email: `guest${i + 1}@example.com`, phone: '+60 10-000 0000', created_at: now })));

  // Three-night stays with a gap, offset per unit, so every day has arrivals, departures and empty units.
  const reservations = [], tasks = [], links = [];
  units.forEach((unit, u) => {
    for (let n = 0, start = -past + (u % 5); start < future; n++, start += 5) {
      const id = `rv-res-${u + 1}-${n}`, checkIn = day(today, start), checkOut = day(today, start + 3);
      const state = start + 3 < 0 || (start + 3 === 0 && u % 2) ? 'checked_out' : start <= 0 ? 'checked_in' : 'confirmed';
      const gross = unit.base_rate * 3;
      reservations.push({
        id, unit_id: unit.id, guest_id: `rv-guest-${((u + n) % GUESTS.length) + 1}`, channel: CHANNELS[(u + n) % 4], external_ref: `DEMO-${u + 1}-${n}`,
        state, check_in: checkIn, check_out: checkOut, check_in_time: '15:00', check_out_time: '11:00', guests_count: 2,
        gross_booking_value: gross, channel_fee: Math.round(gross * 0.15), collected_revenue: gross, ...stamp,
      });
      // One clean per check-out, from a week back to two months out: most for the reviewer's cleaner, some nobody's.
      if (start + 3 < -7 || start + 3 > 60) continue;
      const taskId = `rv-task-${u + 1}-${n}`, done = start + 3 < 0, mine = done || (u + n) % 3 !== 0;
      tasks.push({
        id: taskId, unit_id: unit.id, reservation_id: id, kind: 'turnover', state: done ? 'resolved' : mine ? 'assigned' : 'open', title: 'Turnover clean',
        assignee_id: mine ? CLEANER.id : null, cleaner_id: mine ? 'rv-cleaner-1' : null, scheduled_for: `${checkOut}T11:00:00+08:00`, due_at: `${checkOut}T15:00:00+08:00`, amount: 8000, cleaner_pay: 4500,
        completed_at: done ? `${checkOut}T13:00:00+08:00` : null, completed_by: done ? CLEANER.id : null, requires_photo: 0, ...stamp,
      });
      if (mine) links.push({ id: `rv-link-${taskId}`, task_id: taskId, cleaner_id: 'rv-cleaner-1', user_id: CLEANER.id, position: 0, assigned_at: now });
    }
  });
  await insert('reservations', reservations);
  await insert('tasks', tasks);
  await insert('task_cleaners', links);

  await jobList(tx, today, now);
  await insert('maintenance_issues', DEMO_REPAIRS.map((r) => ({
    id: `rv-repair-${r.n}`, unit_id: r.unit, title: r.title, category: r.category, state: r.state, source: 'staff', reported_at: now, detail: 'Invented for the store review.',
    assignee_kind: r.mine ? 'in_house' : null, assignee_user_id: r.mine ? TECHNICIAN.id : null, technician_id: r.mine ? 'rv-technician-1' : null,
    vendor_name: r.mine ? TECHNICIAN.name : null, task_type_id: r.kind, resolved_at: r.state === 'resolved' ? now : null, ...stamp,
  })));
  // Bills for this month and for last month, which is the month an owner's page opens on.
  const lastMonthEnd = day(`${today.slice(0, 7)}-01`, -1);
  await insert('expenses', [day(today, -10), lastMonthEnd].flatMap((on, m) => units.slice(0, 7).map((u, i) => ({
    id: `rv-expense-${m * 7 + i + 1}`, unit_id: u.id, category: ['electricity', 'water', 'internet'][i % 3], description: 'Sample monthly bill',
    amount: 4500 + i * 900, incurred_on: on, deduct_month: m ? lastMonthEnd.slice(0, 7) : today.slice(0, 7), charge_to: 'owner', created_at: now,
  }))));
  await insert('reviews', Array.from({ length: 6 }, (_, i) => ({
    id: `rv-review-${i + 1}`, unit_id: units[i].id, channel: CHANNELS[i % 3], rating: 4 + (i % 2), comment: 'Sample review text for the store review.',
    reviewed_at: `${day(today, -3 - i)}T10:00:00.000Z`, guest_name: GUESTS[i],
  })));
  await insert('message_threads', [{ id: 'rv-thread-1', guest_id: 'rv-guest-1', unit_id: 'rv-unit-1', guest_name: GUESTS[0], channel: 'airbnb', subject: 'Arrival time', is_read: 0, last_message_at: now }]);
  await insert('messages', [{ id: 'rv-message-1', thread_id: 'rv-thread-1', direction: 'inbound', body: 'Sample message: may we arrive at five?', sent_at: now, is_automated: 0 }]);
  await fieldData(tx, today, now);
  await officeExtras(tx, today, now);
  await standInData(tx, today, now);
  await bookFigures(tx);
  return { units: units.length, reservations: reservations.length, tasks: tasks.length };
}
