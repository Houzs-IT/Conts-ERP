// The engine store review copy's data. All invented: no name, address, phone number or amount here belongs to anyone.
// Dates are counted from the day it is built, so the screens stay populated; build it again before a store submission.
// Fills an EMPTY copy (structure only) and returns the tables it wrote. The caller owns the transaction.
import crypto from 'node:crypto';
import { OFFICE, CLEANER, TECHNICIAN, DEMO_REPAIRS, demoOwners, demoProperties, demoUnits } from '../lib/review-seed.mjs';
import { engineStaffRows } from '../lib/review-engine-staff.mjs';
import { referenceSql } from './reference-data.mjs';

const COMPANY = 1;
/** The engine account the reviewer's sign-on finds (the first row of public.users), and its staff record. */
export const REVIEWER_USER_ID = 1;
const md5Uuid = (s) => crypto.createHash('md5').update(s).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const REVIEWER_STAFF = md5Uuid(`houzs-user:${REVIEWER_USER_ID}`); // scm.sync_user_to_staff makes it
const PHONE = '+60 10-000 0000';
const ADDRESS = '1 Example Road';

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** What recording and paying owners needs in the books (engine/backend/src/conts/owner-invoices.ts): the two suppliers
 *  owed, the accounts their bills and vouchers post to, and one bank to pay from. Invented bank; the account numbers are
 *  the ones the engine names. */
async function ownerBooks(add, co, now) {
  const account = (account_code, account_name, account_type, extra = {}) => co({ account_code, account_name, account_type, is_active: true, ...extra });
  const list = (type, pairs) => pairs.map(([code, name]) => account(code, name, type));
  await add('scm.accounts',
    ...list('ASSET', [['305-0001', 'OWED BY OWNERS']]),
    ...list('LIABILITY', [['400-0000', 'ACCOUNT PAYABLE'], ['405-0004', 'RENT COLLECTED FOR OWNERS'], ['405-0005', 'BILLS PAID BY OWNERS'],
      ['471-0000', 'RENTAL RECEIVED IN ADVANCE'], ['472-0000', 'STAYS PAID IN ANOTHER MONTH']]),
    ...list('INCOME', [['550-0010', 'AIRBNB INCOME'], ['550-0020', 'BOOKING.COM INCOME'], ['550-0040', 'DIRECT BOOKING INCOME'], ['550-0060', 'RENTAL INCOME'],
      ['550-0100', 'LISTING MANAGEMENT FEE'], ['570-0000', 'CLEANING INCOME'], ['570-0010', 'OWNER STAY CLEANING FEE']]),
    ...list('EXPENSE', [['650-0010', 'WATER'], ['650-0020', 'ELECTRICITY'], ['650-0030', 'INTERNET'], ['650-0120', 'MAINTENANCE FEE'], ['650-0130', 'SEWERAGE'],
      ['651-0000', 'RENT TO OWNERS'], ['652-0000', 'PROFIT SHARED WITH OWNERS'], ['900-P006', 'PENALTY']]));
  await add('scm.accounts', account('310-0010', 'SAMPLE BANK', 'ASSET', { acc_money: true, special_type: 'SBK' }));
  await add('scm.acc_bank_letters', co({ account_code: '310-0010', letter: 'S' }));
  await add('scm.suppliers', co({ id: uid(901), code: '400-P002', name: 'PROFIT SHARING', status: 'ACTIVE', currency: 'MYR', created_at: now }),
    co({ id: uid(902), code: '400-L002', name: 'LONG TERM RENTAL', status: 'ACTIVE', currency: 'MYR', created_at: now }));
}

export async function seed(tx, today, lookups) {
  const day = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const at = (n, time = '09:00:00') => `${day(n)}T${time}+08:00`;
  const now = new Date().toISOString();
  const thisYear = (n) => (day(n).slice(0, 4) === today.slice(0, 4) ? day(n) : today);

  const written = new Set();
  const add = async (table, ...rows) => {
    written.add(table);
    let last;
    for (const row of rows) [last] = await tx`insert into ${tx(table)} ${tx(row)} returning *`;
    return last;
  };
  const co = (row) => ({ company_id: COMPANY, ...row });

  await add('public.companies', { id: COMPANY, code: 'HOUZS', name: 'Demo Company' });
  await tx`select setval(pg_get_serial_sequence('public.companies', 'id'), ${COMPANY})`;
  await tx.unsafe(referenceSql());
  for (const { table, rows } of lookups) {
    await tx`insert into ${tx(table)} select * from jsonb_populate_recordset(null::${tx(table)}, ${tx.json(rows)}) on conflict do nothing`;
  }

  // ---- People --------------------------------------------------------------------------------------------------
  const DEPARTMENTS = [
    ['management', 'Management', 'management', 'Director'],
    ['operations', 'Operations', 'staff', 'Operations Staff'],
    ['cleaning', 'Cleaning', 'cleaning', 'Staff'],
    ['maintenance', 'Maintenance', 'maintenance', 'Staff'],
  ];
  for (const [i, [key, name, kind, position]] of DEPARTMENTS.entries()) {
    await add('pos.departments', { id: `rv-dept-${key}`, name, kind, side: kind === 'management' ? 'both' : 'conts', sort: (i + 1) * 10 });
    await add('pos.positions', { id: `rv-pos-${key}`, department_id: `rv-dept-${key}`, name: position, sort: (i + 1) * 10 });
  }
  // The staff rows themselves are in ../lib/review-engine-staff.mjs, which the copy Worker's own test reads too.
  await add('pos.users', ...engineStaffRows(now).map((row) => {
    const dept = row.department.toLowerCase();
    const who = [CLEANER, TECHNICIAN].find((w) => w.id === row.id);
    return { ...row, must_change_password: 0, locale: 'en-MY', side: 'conts', department_id: `rv-dept-${dept}`, position_id: `rv-pos-${dept}`, ...(who ? { employee_id: who.employeeId } : {}) };
  }));

  const role = await add('public.roles', { name: 'Owner', description: 'Full access', permissions: '["*"]', is_system: 1, scope_to_pic: 0 });
  // Not a sales department: the app hides some screens from sales staff.
  const office = await add('public.departments', { name: 'Operations', color: '#3b6ea5', sort_order: 10 });
  const account = (email, name, extra = {}) => ({ email, name, role_id: role.id, status: 'active', department_id: office.id, ...extra });
  const reviewer = await add('public.users', account(OFFICE.email, OFFICE.name, { sso_source: 'conts', phone: PHONE }));
  if (Number(reviewer.id) !== REVIEWER_USER_ID) throw new Error('The copy is not empty: the reviewer is not the first account.');
  const colleague = await add('public.users', account('demo.colleague@example.com', 'Demo Colleague', { phone: PHONE }));
  await add('public.user_companies', { user_id: reviewer.id, company_id: COMPANY }, { user_id: colleague.id, company_id: COMPANY });

  // ---- Mail ----------------------------------------------------------------------------------------------------
  await add('public.email_addresses', co({ id: 'rv-box-1', address: 'hello@example.com', label: 'Enquiries', assigned_user_id: reviewer.id, assigned_user_name: OFFICE.name, active: 1, created_at: now }));
  await add('public.email_threads', co({ id: 'rv-thread-1', mailbox_address: 'hello@example.com', subject: 'Sample enquiry about a kitchen', counterparty_email: 'customer@example.com', counterparty_name: 'Sam Placeholder', status: 'open', last_message_at: at(-1), last_direction: 'inbound', last_snippet: 'Invented message for the store review.', message_count: 1, unread: 1, created_at: at(-1) }));
  await add('public.email_messages', co({ id: 'rv-message-1', thread_id: 'rv-thread-1', direction: 'inbound', from_address: 'customer@example.com', from_name: 'Sam Placeholder', to_addresses: '["hello@example.com"]', subject: 'Sample enquiry about a kitchen', text_body: 'Invented message for the store review.', received_at: at(-1), created_at: at(-1) }));
  await add('public.mail_address_requests', co({ id: 'rv-mail-request-1', user_id: colleague.id, address: 'projects@example.com', status: 'requested', created_at: at(-2) }));

  // ---- Project settings ----------------------------------------------------------------------------------------
  const brand = await add('public.project_brands', co({ name: 'Demo Living', color: '#8a6d3b', sort_order: 10, active: 1, finance_kind: 'RENOVATION', side: 'conts' }));
  const eventType = await add('public.project_event_types', { slug: 'demo-exhibition', name: 'Demo exhibition', sort_order: 10, active: 1 });
  await add('public.project_contractors', { name: 'Example Contractor', active: 1, share_export_scope: 'month', created_at: now });
  await add('public.project_organizers', { name: 'Example Organiser', active: 1, created_at: now });
  await add('public.project_venues', co({ name: 'Sample Exhibition Hall', state: 'Selangor', active: 1, created_at: now }));
  await add('public.project_cost_rates', { brand: 'Demo Living', transport_pct: 2, merchandise_pct: 45, commission_normal_pct: 3, updated_at: now });
  const template = await add('public.project_checklist_templates', co({ name: 'Demo renovation checklist', active: 1, project_kind: 'renovation', created_at: now }));
  const templateSection = await add('public.project_checklist_template_sections', co({ template_id: template.id, name: 'Design', sort_order: 10, stage_key: 'design' }));
  await add('public.project_checklist_template_items', co({ template_id: template.id, section_id: templateSection.id, seq: 10, title: 'Site measurement', requires_review: 0, crew_visible: 1 }));

  // The reviewer as a person on projects (the engine would add this row from the staff list on first read): design lead,
  // 3D, 2D and site, so the calendar's own view has work in it.
  const { id: me } = await add('public.project_people', co({ name: OFFICE.name, active: true, user_id: reviewer.id, pos_user_id: OFFICE.id }));

  // ---- Projects: last month's, this one, next month's ----------------------------------------------------------
  const project = (code, name, extra) => co({
    code, name, stage: 'confirmed', project_kind: 'renovation', brand: 'Demo Living', customer_name: 'Sam Placeholder', customer_phone: PHONE,
    building: 'Sample Heights', unit_no: 'A-10-01', site_address: ADDRESS, state: 'Selangor', salesperson_name: OFFICE.name,
    salesperson_staff_id: REVIEWER_STAFF, designer_person_id: me, reno_pic_person_id: me, created_by: reviewer.id, created_at: now, updated_at: now, ...extra,
  });
  const running = await add('public.projects', project('DEMO-001', 'Sample Heights A-10-01', { start_date: thisYear(-20), end_date: day(40), reno_stage: 'furniture', planned_handover_date: day(35), signed_at: at(-30) }));
  const past = await add('public.projects', project('DEMO-002', 'Placeholder Residences B-11-02', { start_date: thisYear(-90), end_date: day(-20), reno_stage: 'warranty', handed_over_at: at(-20), signed_at: at(-100) }));
  const next = await add('public.projects', project('DEMO-003', 'Sample Heights A-12-03', { start_date: day(20), end_date: day(90), reno_stage: 'design', planned_handover_date: day(85) }));
  const fair = await add('public.projects', co({ code: 'DEMO-004', name: 'Demo home fair', stage: 'completed', project_kind: 'exhibition', brand: 'Demo Living', event_type_id: eventType.id, start_date: thisYear(-7), end_date: thisYear(-3), venue: 'Sample Exhibition Hall', state: 'Selangor', organizer: 'Example Organiser', created_by: reviewer.id, created_at: now, updated_at: now }));
  await add('public.project_finance', { project_id: fair.id, rental: 3000, total_sales: 18000, updated_at: now });
  await add('public.project_finance_lines', { project_id: fair.id, kind: 'income', category: 'sales', description: 'Invented takings', amount: 18000, occurred_at: thisYear(-3), company_id: COMPANY, created_at: now });
  // A chat note by someone else: "Report message" and "Report this person" show only under one (ProjectChat). The chat is
  // on the exhibition project's page; a renovation project opens a workspace without it.
  await add('public.project_activity', co({ project_id: fair.id, action: 'note', user_id: colleague.id, note: 'Invented note: the booth banner is packed and ready to go.', created_at: new Date(at(-1)).toISOString() }));
  for (const p of [running, next]) {
    const section = await add('public.project_checklist_sections', co({ project_id: p.id, name: 'Design', sort_order: 10, stage_key: 'design' }));
    await add('public.project_checklist', co({ project_id: p.id, section_id: section.id, seq: 10, title: 'Site measurement', status: 'pending', due_date: day(3), owner_user_id: reviewer.id }));
  }
  const visit = (p, n, time) => co({ project_id: p.id, on_date: day(n), at_time: time, type: 'site_visit', note: 'Invented site visit', person_id: me, person_ids: [me], created_by: reviewer.id });
  await add('public.project_beta_events', visit(running, 0, '10:00'), visit(next, 5, '14:00'));
  // Deadlines that are always close to the build day: a 3D drawing started two days ago, and a site measure booked.
  await add('public.project_beta_design', co({ project_id: next.id, start_3d_on: day(-2), person_3d_id: me, person_3d_ids: [me], person_2d_id: me, person_2d_ids: [me] }));
  await add('public.project_beta_appointments', co({ project_id: next.id, kind: 'site_measure', on_date: day(3), at_time: '11:00', person_id: me, person_ids: [me], with_text: 'Sam Placeholder', created_by: reviewer.id }));
  await add('public.project_defects', co({ project_id: past.id, phase: 'snag', reported_by_role: 'customer', item_description: 'Cabinet door needs adjusting', location: 'Kitchen', reported_by: reviewer.id, reported_at: at(-10), trade: 'carpenter', due_date: day(5), resolved: 0 }));
  const handover = await add('public.handover_checklist_templates', co({ name: 'Demo handover checklist', active: true, created_by: reviewer.id }));
  await add('public.handover_checklist_template_items', { template_id: handover.id, sequence: 10, area: 'Kitchen', item: 'Doors close properly', criteria: 'No gaps' });

  // ---- Service cases -------------------------------------------------------------------------------------------
  const lookup = { slug: 'demo', name: 'Demo', sort_order: 10, active: 1 };
  await add('public.assr_resolution_methods', { ...lookup, slug: 'repair', name: 'Repair on site' });
  await add('public.assr_issue_categories', { ...lookup, slug: 'fitting', name: 'Fitting' });
  await add('public.assr_product_categories', { ...lookup, slug: 'cabinet', name: 'Cabinet' });
  await add('public.assr_ncr_categories', { ...lookup, slug: 'workmanship', name: 'Workmanship' });
  await add('public.assr_priorities', { ...lookup, slug: 'normal', name: 'Normal', sla_hours: 72 });
  const serviceCase = (n, extra) => co({
    assr_no: `ASSR-DEMO-${n}`, doc_no: 'SO-DEMO-0001', status: 'open', stage: 'pending_review', customer_name: 'Sam Placeholder', phone: PHONE, addr1: ADDRESS,
    item_code: 'DEMO-CAB-1', complaint_issue: 'Cabinet hinge is loose', issue_category: 'fitting', priority: 'normal', sales_agent: OFFICE.name,
    complained_date: day(-n), created_by: reviewer.id, created_at: at(-n), updated_at: at(-n), stage_entered_at: at(-n), ...extra,
  });
  const caseOne = await add('public.assr_cases', serviceCase(1, { assigned_to: reviewer.id, project_id: past.id }));
  await add('public.assr_cases', serviceCase(2, { assigned_to: colleague.id, complaint_issue: 'Paint touch-up in the living room' }));

  // ---- Stock places, products, suppliers, customers ------------------------------------------------------------
  const main = await add('scm.warehouses', co({ id: uid(101), code: 'DEMO-WH', name: 'Demo Warehouse', type: 'warehouse', is_default: true, city: 'Shah Alam', state: 'Selangor', postcode: '40000' }));
  const second = await add('scm.warehouses', co({ id: uid(102), code: 'DEMO-SR', name: 'Demo Showroom', type: 'showroom', is_showroom: true, state: 'Selangor' }));
  const rack = await add('scm.warehouse_racks', co({ id: uid(103), warehouse_id: main.id, rack: 'A1', position: '1', status: 'OCCUPIED' }));
  const CAB = 'DEMO-CAB-1';
  const SOFA = 'DEMO-SOFA-1';
  const BOARD = 'DEMO-BOARD';
  const product = (code, name, category, price, extra = {}) => co({ id: `rv-product-${code}`, code, name, category, sub_category: { FURNITURE: 'ACCESSORY', RAW: 'BOARD' }[category] ?? null, uom: 'UNIT', base_price_sen: price, sell_price_sen: price, cost_price_sen: Math.round(price / 2), ...extra });
  await add('scm.mfg_products', product(CAB, 'Sample base cabinet', 'FURNITURE', 120000), product(SOFA, 'Sample sofa', 'SOFA', 250000), product(BOARD, 'Sample plywood board', 'RAW', 8000));
  const supplier = await add('scm.suppliers', co({ id: uid(110), code: 'DEMO-SUP', name: 'Example Supplies', phone: PHONE, email: 'orders@example.com', status: 'ACTIVE', currency: 'MYR' }));
  await add('scm.supplier_material_bindings', co({ supplier_id: supplier.id, material_kind: 'mfg_product', item_code: CAB, material_name: 'Sample base cabinet', supplier_sku: 'EX-CAB', unit_price_sen: 60000, is_main_supplier: true }));
  const customer = await add('scm.customers', co({ id: uid(111), name: 'Sam Placeholder', phone: PHONE, email: 'customer@example.com', address: ADDRESS, city: 'Petaling Jaya', state: 'Selangor', postcode: '46000' }));

  // Stock: a receipt into the warehouse, an issue out of it.
  const movement = (n, type, code, name, qty, extra = {}) => co({ id: uid(120 + n), movement_type: type, warehouse_id: main.id, item_code: code, product_name: name, variant_key: '', qty, unit_cost_sen: 60000, total_cost_sen: 60000 * Math.abs(qty), source_doc_no: 'DEMO-OPENING', performed_by: REVIEWER_STAFF, movement_date: day(-30), ...extra });
  await add('scm.inventory_movements', movement(1, 'IN', CAB, 'Sample base cabinet', 10), movement(2, 'IN', SOFA, 'Sample sofa', 4));
  // A rack in each place: the racks screen opens on one of them.
  const shelf = await add('scm.warehouse_racks', co({ id: uid(104), warehouse_id: second.id, rack: 'S1', position: '1', status: 'OCCUPIED' }));
  const stocked = (rackId, qty) => co({ rack_id: rackId, item_code: CAB, variant_key: '', product_name: 'Sample base cabinet', qty, stocked_in_date: day(-30) });
  await add('scm.warehouse_rack_items', stocked(rack.id, 4), stocked(shelf.id, 1));
  const adjustment = await add('scm.stock_adjustments', co({ id: uid(140), adjustment_no: 'ADJ-DEMO-1', warehouse_id: main.id, notes: 'Invented count difference', created_by: REVIEWER_STAFF }));
  await add('scm.stock_adjustment_lines', co({ stock_adjustment_id: adjustment.id, line_no: 1, item_code: CAB, product_name: 'Sample base cabinet', variant_key: '', qty: -1, unit_cost_sen: 60000, reason_code: 'count' }));
  const transfer = await add('scm.stock_transfers', co({ id: uid(141), transfer_no: 'ST-DEMO-1', status: 'POSTED', posted_at: at(-1), from_warehouse_id: main.id, to_warehouse_id: second.id, transfer_date: day(1), created_by: REVIEWER_STAFF }));
  await add('scm.stock_transfer_lines', co({ stock_transfer_id: transfer.id, item_code: CAB, product_name: 'Sample base cabinet', variant_key: '', qty: 1 }));
  const take = await add('scm.stock_takes', co({ id: uid(142), take_no: 'TAKE-DEMO-1', status: 'OPEN', warehouse_id: main.id, scope_type: 'ALL', take_date: day(0), created_by: REVIEWER_STAFF }));
  await add('scm.stock_take_lines', co({ stock_take_id: take.id, item_code: CAB, product_name: 'Sample base cabinet', variant_key: '', system_qty: 10 }));

  // The Hinlim stock screen lists what this supplier code is bound to; the review Worker's stand-in answers for it.
  const stockSupplier = await add('scm.suppliers', co({ id: uid(112), code: '400-H004', name: 'Example Furniture Supplier', phone: PHONE, status: 'ACTIVE', currency: 'MYR' }));
  await add('scm.supplier_material_bindings', co({ supplier_id: stockSupplier.id, material_kind: 'mfg_product', item_code: SOFA, material_name: 'Sample sofa', supplier_sku: 'DEMO-H1', unit_price_sen: 125000 }));

  // ---- Quotations and packages ---------------------------------------------------------------------------------
  const pack = await add('scm.reno_quotation_templates', co({ id: uid(201), code: 'DEMO-PACK', name: 'Demo starter package', kind: 'PACKAGE', status: 'ACTIVE', brand_id: brand.id, print_format: 'AMOUNT', active: true }));
  const quote = await add('scm.reno_quotations', co({ id: uid(202), quote_no: 'QT-DEMO-1', project_id: next.id, brand_id: brand.id, status: 'SENT', current_rev: 1, template_id: pack.id, created_by: OFFICE.name }));
  await add('scm.reno_quotation_revisions', co({ quotation_id: quote.id, rev_no: 1, doc_no: 'QT-DEMO-1', customer_name: 'Sam Placeholder', customer_phone: PHONE, building: 'Sample Heights', unit_no: 'A-12-03', doc_date: day(-3), valid_until: day(27), salesperson_id: REVIEWER_STAFF, prepared_by: OFFICE.name }));

  // ---- Sales orders, variation orders, deliveries, invoices, returns -------------------------------------------
  const order = async (n, extra, line = {}) => {
    const docNo = `SO-DEMO-000${n}`;
    const total = 240000;
    await add('scm.mfg_sales_orders', co({
      doc_no: docNo, so_date: day(-n), debtor_name: 'Sam Placeholder', customer_id: customer.id, phone: PHONE, address1: ADDRESS, city: 'Petaling Jaya',
      customer_state: 'Selangor', postcode: '46000', agent: OFFICE.name, salesperson_id: REVIEWER_STAFF, created_by: REVIEWER_STAFF, branding: 'Demo Living',
      status: 'CONFIRMED', local_total_sen: total, total_revenue_sen: total, balance_sen: total, line_count: 1, warehouse_id: main.id,
      customer_delivery_date: day(3 + n), processing_date: day(-n), ...extra,
    }));
    const item = await add('scm.mfg_sales_order_items', co({
      id: uid(300 + n), doc_no: docNo, item_group: 'FURNITURE', item_code: CAB, description: 'Sample base cabinet', uom: 'UNIT', qty: 2, unit_price_sen: 120000,
      total_sen: total, total_inc_sen: total, balance_sen: total, unit_cost_sen: 60000, warehouse_id: main.id, line_no: 1, line_date: day(-n),
      line_delivery_date: day(3 + n), stock_status: 'PENDING', ...line,
    }));
    return { docNo, item };
  };
  const reno = await order(1, { so_kind: 'RENOVATION', status: 'RENO_CONFIRMED', project_id: running.id, building: 'Sample Heights', unit_no: 'A-10-01' });
  const goods = await order(2, {}, { stock_status: 'READY', stock_qty_ready: 2 }); // ready, not yet scheduled
  const delivered = await order(3, { status: 'DELIVERED' });
  const toLoad = await order(4, { status: 'READY_TO_SHIP' });
  const drafted = await order(5, { project_id: running.id });
  // Delivery time arrangement lists orders that are ready and have a confirmed date: one waiting for a time, one on a trip.
  const dated = { amended_delivery_date: day(0), customer_delivery_date: day(0) };
  const ready = { stock_status: 'READY', stock_qty_ready: 2 };
  await order(6, dated, ready);
  const timed = await order(7, dated, ready);

  await add('scm.reno_so_contracts', co({ so_doc_no: reno.docNo, project_id: running.id, customer_name: 'Sam Placeholder', building: 'Sample Heights', unit_no: 'A-10-01', doc_date: day(-1), signed_on: day(-1), original_contract_sen: 240000, created_by: OFFICE.name }));
  // The manager rate caps the salesperson's; half is released once half is collected. The customer has paid more than
  // half, and part of what that releases is paid out, so there is something left to claim.
  const half = (label, value) => ({ label, kind: 'collected', value, releaseBp: 5000 });
  await add('scm.reno_commission_schemes', co({ name: 'Demo commission', manager_bp: 400, company_pool_bp: 0, tiers: tx.json([{ fromSen: 0, bp: 300 }]), stages: tx.json([half('Half collected', 5000), half('Paid in full', 10000)]), active: true }));
  await add('scm.mfg_sales_order_payments', co({ so_doc_no: reno.docNo, paid_at: day(0), method: 'transfer', amount_sen: 144000, is_deposit: true, note: 'Invented payment', created_by: REVIEWER_STAFF }));
  await tx`update scm.mfg_sales_orders set balance_sen = balance_sen - 144000 where doc_no = ${reno.docNo}`;
  await add('scm.reno_commission_payouts', co({ so_doc_no: reno.docNo, staff_id: REVIEWER_STAFF, amount_sen: 1500, paid_on: day(0), note: 'Invented payout', created_by: OFFICE.name }));

  await add('scm.so_amendments', co({ id: uid(210), so_doc_no: goods.docNo, amendment_no: 'VO-DEMO-1', status: 'REQUESTED', reason: 'Customer asked for one more cabinet', requested_by: REVIEWER_STAFF }));
  await add('scm.so_amendment_lines', co({ amendment_id: uid(210), sales_order_item_id: goods.item.id, change_type: 'QTY', new_qty: 3 }));

  const deliveryOrder = async (n, so, extra, qty = 2) => {
    const id = uid(400 + n);
    await add('scm.delivery_orders', co({
      id, do_number: `DO-DEMO-000${n}`, so_doc_no: so.docNo, debtor_name: 'Sam Placeholder', do_date: day(0), expected_delivery_at: day(0), customer_delivery_date: day(0),
      address1: ADDRESS, city: 'Petaling Jaya', state: 'Selangor', postcode: '46000', phone: PHONE, warehouse_id: main.id, salesperson_id: REVIEWER_STAFF,
      created_by: REVIEWER_STAFF, building: 'Sample Heights', unit_no: 'A-10-01', local_total_sen: qty * 120000, line_count: 1, ...extra,
    }));
    const item = await add('scm.delivery_order_items', co({ id: uid(410 + n), delivery_order_id: id, so_item_id: so.item.id, item_code: CAB, description: 'Sample base cabinet', qty, unit_price_sen: 120000, line_total_sen: qty * 120000, uom: 'UNIT', line_no: 1 }));
    return { id, number: `DO-DEMO-000${n}`, item };
  };
  const signed = await deliveryOrder(1, delivered, { status: 'DELIVERED', delivered_at: at(-1) });
  const loaded = await deliveryOrder(2, toLoad, { status: 'LOADED' });
  await deliveryOrder(3, drafted, { status: 'DRAFT', time_range: '10am - 12pm', project_id: running.id });
  // One of the two cabinets goes out on today's trip; the order still waits for the other.
  const booked = await deliveryOrder(4, timed, { status: 'LOADED', time_range: '2pm - 4pm' }, 1);

  const invoice = await add('scm.sales_invoices', co({ id: uid(420), invoice_number: 'SI-DEMO-0001', so_doc_no: delivered.docNo, delivery_order_id: signed.id, debtor_name: 'Sam Placeholder', invoice_date: day(-1), due_date: day(29), subtotal_sen: 240000, total_sen: 240000, status: 'SENT', created_by: REVIEWER_STAFF, salesperson_id: REVIEWER_STAFF, line_count: 1 }));
  await add('scm.sales_invoice_items', co({ sales_invoice_id: invoice.id, so_item_id: delivered.item.id, do_item_id: signed.item.id, item_code: CAB, description: 'Sample base cabinet', qty: 2, unit_price_sen: 120000, line_total_sen: 240000, line_no: 1 }));
  const salesReturn = await add('scm.delivery_returns', co({ id: uid(421), return_number: 'DR-DEMO-0001', delivery_order_id: signed.id, do_doc_no: signed.number, debtor_name: 'Sam Placeholder', return_date: day(0), reason: 'Scratched door', status: 'PENDING', created_by: REVIEWER_STAFF, warehouse_id: main.id }));
  await add('scm.delivery_return_items', co({ delivery_return_id: salesReturn.id, do_item_id: signed.item.id, item_code: CAB, description: 'Sample base cabinet', qty_returned: 1, unit_price_sen: 120000 }));

  // ---- Purchasing ----------------------------------------------------------------------------------------------
  const purchase = async (n, extra) => {
    const id = uid(500 + n);
    await add('scm.purchase_orders', co({ id, po_number: `PO-DEMO-000${n}`, supplier_id: supplier.id, status: 'SUBMITTED', po_date: day(-10), expected_at: day(5), purchase_location_id: main.id, subtotal_sen: 120000, total_sen: 120000, created_by: REVIEWER_STAFF, submitted_at: at(-10), project_id: running.id, ...extra }));
    const item = await add('scm.purchase_order_items', co({ id: uid(510 + n), purchase_order_id: id, material_kind: 'mfg_product', item_code: CAB, material_name: 'Sample base cabinet', qty: 2, unit_price_sen: 60000, line_total_sen: 120000, warehouse_id: main.id, delivery_date: day(5), line_no: 1, so_item_id: n === 1 ? drafted.item.id : null }));
    return { id, number: `PO-DEMO-000${n}`, item };
  };
  const ordered = await purchase(1, {});
  const received = await purchase(2, { status: 'RECEIVED', received_at: at(-3) });
  await add('scm.po_amendments', co({ id: uid(520), po_id: ordered.id, po_number: ordered.number, amendment_no: 'POA-DEMO-1', status: 'REQUESTED', reason: 'Supplier can deliver later', requested_by: REVIEWER_STAFF }));
  await add('scm.po_amendment_lines', co({ amendment_id: uid(520), purchase_order_item_id: ordered.item.id, change_type: 'DATE', new_delivery_date: day(9) }));
  await add('scm.document_cancel_requests', co({ doc_type: 'PO', doc_key: ordered.id, doc_number: ordered.number, doc_status_at_request: 'SUBMITTED', status: 'REQUESTED', reason: 'Ordered twice by mistake', requested_by: colleague.id, requested_by_name: 'Demo Colleague' }));
  const grn = await add('scm.grns', co({ id: uid(530), grn_number: 'GRN-DEMO-0001', purchase_order_id: received.id, supplier_id: supplier.id, received_at: day(-3), status: 'POSTED', posted_at: at(-3), warehouse_id: main.id, subtotal_sen: 120000, total_sen: 120000, created_by: REVIEWER_STAFF, project_id: running.id }));
  const grnItem = await add('scm.grn_items', co({ id: uid(531), grn_id: grn.id, purchase_order_item_id: received.item.id, material_kind: 'mfg_product', item_code: CAB, material_name: 'Sample base cabinet', qty_received: 2, qty_accepted: 2, unit_price_sen: 60000, line_total_sen: 120000 }));
  const bill = await add('scm.purchase_invoices', co({ id: uid(532), invoice_number: 'PI-DEMO-0001', supplier_invoice_ref: 'EX-1001', supplier_id: supplier.id, purchase_order_id: received.id, grn_id: grn.id, invoice_date: day(-2), due_date: day(28), subtotal_sen: 120000, total_sen: 120000, status: 'POSTED', posted_at: at(-2), created_by: REVIEWER_STAFF }));
  await add('scm.purchase_invoice_items', co({ purchase_invoice_id: bill.id, grn_item_id: grnItem.id, material_kind: 'mfg_product', item_code: CAB, material_name: 'Sample base cabinet', qty: 2, unit_price_sen: 60000, line_total_sen: 120000 }));
  const purchaseReturn = await add('scm.purchase_returns', co({ id: uid(533), return_number: 'PR-DEMO-0001', purchase_order_id: received.id, grn_id: grn.id, supplier_id: supplier.id, return_date: day(-1), reason: 'Damaged corner', status: 'POSTED', posted_at: at(-1), created_by: REVIEWER_STAFF }));
  await add('scm.purchase_return_items', co({ purchase_return_id: purchaseReturn.id, grn_item_id: grnItem.id, material_kind: 'mfg_product', item_code: CAB, material_name: 'Sample base cabinet', qty_returned: 1, unit_price_sen: 60000 }));

  // ---- Production ----------------------------------------------------------------------------------------------
  const production = await add('scm.production_orders', co({ id: uid(601), po_number: 'MO-DEMO-0001', supplier_id: supplier.id, status: 'SUBMITTED', po_date: day(-4), expected_at: day(6), purchase_location_id: main.id, subtotal_sen: 120000, total_sen: 120000, created_by: REVIEWER_STAFF, submitted_at: at(-4), project_id: running.id, plan_start: day(0), production_time_days: 3 }));
  await add('scm.production_order_items', co({ production_order_id: production.id, material_kind: 'mfg_product', item_code: CAB, material_name: 'Sample base cabinet', qty: 2, unit_price_sen: 60000, line_total_sen: 120000, warehouse_id: main.id, delivery_date: day(6), line_no: 1 }));
  await add('scm.sku_compositions', co({ sku_code: CAB, material_code: BOARD, qty: 3, updated_by: reviewer.id }));

  // ---- Fleet, trips, delivery planning -------------------------------------------------------------------------
  const lorry = await add('scm.lorries', co({ id: uid(701), plate: 'DEMO 1', type: 'LORRY_14FT', warehouse_id: main.id, active: true, capacity_m3: 18, max_sets: 6 }));
  const driver = await add('scm.drivers', co({ id: uid(702), driver_code: 'DEMO-D1', name: 'Demo Driver', phone: PHONE, active: true, in_house: true }));
  const trip = await add('scm.trips', co({ id: uid(703), trip_no: 'TRIP-DEMO-1', trip_date: day(0), lorry_id: lorry.id, driver_id: driver.id, warehouse_id: main.id, trip_type: 'DELIVERY', status: 'PLANNED', created_by: REVIEWER_STAFF }));
  const stop = (n, doId) => co({ trip_id: trip.id, stop_no: n, stop_type: 'DELIVERY', do_id: doId, customer_name: 'Sam Placeholder', address: ADDRESS, revenue_sen: 240000 });
  await add('scm.trip_stops', stop(1, loaded.id), stop(2, booked.id));
  await add('scm.dp_orders', co({ dp_no: 'DP-DEMO-0001', job_type: 'PICKUP', party_type: 'CUSTOMER', party_name: 'Sam Placeholder', contact_name: 'Sam Placeholder', contact_phone: PHONE, address1: ADDRESS, city: 'Petaling Jaya', postcode: '46000', state: 'Selangor', requested_date: day(2), status: 'PENDING', assr_case_id: caseOne.id, remark: 'Invented collection', warehouse_id: main.id }));

  // The day map places orders from the address cache (no map service in the copy): the sample addresses, at made-up
  // points.
  const place = (address, lat, lng) => ({ normalized_address: address, raw_address: address, lat, lng });
  await add('scm.geocode_cache', place('1 example road 46000 selangor', 3.1, 101.61), place('shah alam 40000 selangor', 3.07, 101.52));

  // ---- Claims: the office reviewer, and the two field sign-ins -------------------------------------------------
  // The app copy's own places, owners, units and repairs, so that what names one there is found here.
  const stamp = { created_at: now, updated_at: now };
  await add('pos.properties', ...demoProperties(stamp));
  await add('pos.owners', ...demoOwners(stamp));
  await add('pos.units', ...demoUnits(stamp));
  await add('pos.maintenance_issues', ...DEMO_REPAIRS.map((r) => ({
    id: `rv-repair-${r.n}`, unit_id: r.unit, title: r.title, category: r.category, state: r.state, source: 'staff', reported_at: now,
    assignee_kind: r.mine ? 'in_house' : null, assignee_user_id: r.mine ? TECHNICIAN.id : null, resolved_at: r.state === 'resolved' ? now : null, ...stamp,
  })));

  await ownerBooks(add, co, now);

  // Projects run as renovation projects, as on the live engine: a quotation and a service case read theirs.
  await add('public.app_settings', { key: 'projects_mode', value: 'renovation' });

  // The engine writes supply chain records as its own system staff row, which the live database has from before the
  // migrations: without it saving an invoice is refused.
  await add('scm.staff', { id: '00000000-0000-4000-8000-000000000001', staff_code: 'SYSTEM', name: 'System', role: 'super_admin', initials: 'SY', color: '#666666', active: false });

  // Finance's set-up a cleaning invoice for an outside client needs: the one customer for them all, and the cleaning
  // group's accounts.
  await add('scm.debtors', co({ code: '300-C002', name: 'CLEANING CUSTOMER', control_account: '1100', is_active: true }));
  await add('scm.acc_item_groups', { code: 'CLEANING', name: 'Cleaning', is_active: true });
  await add('scm.acc_item_group_accounts', co({ group_code: 'CLEANING', purchase_account: '5000', sales_account: '4000', sales_return_account: '4000', purchase_return_account: '5000' }));

  // The float needs its petty cash account before its keeper can ask for a top-up.
  await add('scm.accounts', co({ account_code: '1001', account_name: 'Petty Cash - Management', account_type: 'ASSET', is_active: true }));
  const float = await add('scm.petty_cash_floats', co({ id: uid(801), department_id: 'rv-dept-management', keeper_user_id: OFFICE.id, float_sen: 50000, active: true, created_by: OFFICE.id, account_code: '1001' }));
  const receipt = async (n, who, source, extra = {}) => {
    const id = uid(810 + n);
    await add('scm.staff_receipts', co({ id, receipt_no: `RC-DEMO-000${n}`, submitter_user_id: who.id, spend_date: today, amount_sen: 1850, vendor_name: 'Example Hardware', note: 'Invented receipt', status: 'HANDED_IN', source, ...extra }));
    await add('scm.staff_receipt_lines', { receipt_id: id, department: 'rental', unit_id: 'rv-unit-1', amount_sen: 1850, description: 'Sample screws and glue', sort: 0 });
  };
  await receipt(1, OFFICE, 'property_os', { float_id: float.id });
  await receipt(2, CLEANER, 'field_app');
  await receipt(3, TECHNICIAN, 'field_app');
  const request = async (n, who, status, extra = {}) => {
    const id = uid(820 + n);
    await add('scm.payment_requests', co({ id, request_no: `PRQ-DEMO-000${n}`, type: 'PAYMENT', requester_user_id: who.id, payee_name: 'Example Hardware', amount_sen: 45000, status, note: 'Invented request', ...extra }));
    await add('scm.payment_request_lines', { request_id: id, department: 'supply', project_id: running.id, amount_sen: 45000, description: 'Sample fittings', sort: 0 });
  };
  await request(1, OFFICE, 'SUBMITTED');
  await request(2, CLEANER, 'SUBMITTED');
  await request(3, TECHNICIAN, 'SUBMITTED');
  await request(4, CLEANER, 'RENO_REVIEW');
  return [...written];
}
