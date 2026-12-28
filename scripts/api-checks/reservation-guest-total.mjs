import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const now = new Date().toISOString();
const myt = new Date(Date.now() + 8 * 3600e3);
const monthBack = (n) => new Date(Date.UTC(myt.getUTCFullYear(), myt.getUTCMonth() - n, 1)).toISOString().slice(0, 7);
const MONTH = monthBack(1), EARLIER = monthBack(2);

const OWNER = 'rgt-owner', PROP = 'rgt-prop', UNIT = 'rgt-u';
const RES = 'rgt-direct', OTA_RES = 'rgt-airbnb', OWNER_STAY = 'rgt-owner-stay', CANCELLED = 'rgt-cancelled';
const ofOwner = `SELECT id FROM units WHERE owner_id = '${OWNER}'`;
await db(`DELETE FROM issued_documents WHERE reservation_id IN (SELECT id FROM reservations WHERE unit_id IN (${ofOwner}))`).catch(() => {});
for (const table of ['owner_report_locks', 'company_late_changes', 'reservations']) await db(`DELETE FROM ${table} WHERE unit_id IN (${ofOwner})`).catch(() => {});
await db(`UPDATE units SET contract_id = NULL WHERE owner_id = $1`, OWNER);
await db(`DELETE FROM owner_contracts WHERE owner_id = $1`, OWNER);
await db(`DELETE FROM units WHERE owner_id = $1`, OWNER);
await db(`DELETE FROM properties WHERE id = $1`, PROP);
await db(`DELETE FROM owners WHERE id = $1`, OWNER);

await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, 'Total Owner', 'total-owner@example.invalid', $2, $2)`, OWNER, now);
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'Total Court', 'Check', 'Check', 'Check', $2, $2)`, PROP, now);
await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $2, $3, 'T-01', 0, 0, $4, $4)`, UNIT, PROP, OWNER, now);
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
  VALUES ('rgt-c', $1, $2, 25, '2020-01-01', NULL, $3, 'management', 'management', 0, 0, 0)`, OWNER, UNIT, now);
await db(`UPDATE units SET contract_id = 'rgt-c' WHERE id = $1`, UNIT);
const reservation = (id, channel, state, inn, out, gross, fee, extra = {}) => db(`
  INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, guests_count, gross_booking_value, channel_fee, collected_revenue, room_revenue, created_at, updated_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, 2, $8, $9, 0, $10, $11, $11)`, id, UNIT, channel, id.toUpperCase(), state, inn, out, gross, fee, extra.room ?? null, now);
await reservation(RES, 'direct', 'checked_out', `${MONTH}-10`, `${MONTH}-11`, 17900, 0, { room: 17900 });
await reservation(OTA_RES, 'airbnb', 'checked_out', `${EARLIER}-14`, `${EARLIER}-16`, 30000, 4500);
await reservation(OWNER_STAY, 'owner_stay', 'checked_out', `${MONTH}-18`, `${MONTH}-19`, 0, 0);
await reservation(CANCELLED, 'direct', 'cancelled', `${MONTH}-20`, `${MONTH}-22`, 20000, 0);

const drawer = async (id, role = 'management') => (await call('GET', `/api/reservations/${id}`, undefined, role)).json;
const income = async () => (await call('GET', `/api/portfolio/owner-report?month=${MONTH}`)).json?.rows?.find(r => r.unitId === UNIT)?.revenue;
const change = (id, body, role = 'management') => call('PATCH', `/api/reservations/${id}/amount`, body, role);
const row = async (id) => (await db(`SELECT gross_booking_value::int AS gross, room_revenue::int AS room FROM reservations WHERE id = $1`, id))[0];

let d = await drawer(RES);
check('the drawer offers Change guest total after checkout', d?.can?.changeAmount === true, JSON.stringify(d?.can));
check('it shows RM 179.00 and no disagreement', d?.money?.gross === 17900 && !d?.ledger?.disagree, JSON.stringify(d?.ledger?.disagree));
check('the Unit report counts RM 179.00 for the month', (await income()) === 17900, String(await income()));

let r = await call('POST', '/api/guest-documents', { type: 'invoice', reservationId: RES });
check('an invoice is issued for RM 179.00', r.status === 201 && Number(r.json?.amount ?? 17900) === 17900, r.text);
const oldInvoice = r.json?.docNo;
r = await change(RES, { grossBookingValue: 15000, reason: 'Guest was given a discount' });
check('management changes the guest total to RM 150.00', r.status === 200 && r.json?.changed === true && r.json?.grossBookingValue === 15000, r.text);
check('no locked month, so no notice', !r.json?.notice, r.text);
check('the answer says the invoice was replaced', new RegExp(`${oldInvoice} was voided and \\S+ issued for the new total`).test(r.json?.effects?.invoice ?? ''), r.text);
const saved = await row(RES);
check('saved: RM 150.00, and the accommodation figure moved with it', saved.gross === 15000 && saved.room === 15000, JSON.stringify(saved));
const invoices = await db(`SELECT doc_no, amount::int AS amount, voided_at FROM issued_documents WHERE reservation_id = $1 AND doc_type = 'invoice' ORDER BY issued_at`, RES);
check('the old invoice is voided', invoices.some(i => i.doc_no === oldInvoice && i.voided_at), JSON.stringify(invoices));
check('a new invoice is live for RM 150.00', invoices.filter(i => !i.voided_at).length === 1 && invoices.find(i => !i.voided_at)?.amount === 15000, JSON.stringify(invoices));

d = await drawer(RES);
check('the drawer shows RM 150.00, accommodation RM 150.00, no disagreement',
  d?.money?.gross === 15000 && d?.ledger?.guestLines?.find(l => l.key === 'room')?.amount === 15000 && !d?.ledger?.disagree, JSON.stringify(d?.ledger));
const event = d?.timeline?.find(e => e.label === 'Guest total changed');
check('the timeline says who changed it, from what and why', event?.detail === 'RM 179.00 to RM 150.00 · Reason: Guest was given a discount' && !!event?.actor, JSON.stringify(event));
check('the Unit report counts RM 150.00 for the month', (await income()) === 15000, String(await income()));
const audits = await db(`SELECT before_state, after_state FROM audit_log WHERE action = 'reservation.amount' AND entity_id = $1`, RES);
check('audited with the totals before and after', audits.length === 1 && JSON.parse(audits[0].before_state).grossBookingValue === 17900 && JSON.parse(audits[0].after_state).grossBookingValue === 15000, JSON.stringify(audits));
r = await change(RES, { grossBookingValue: 15000 });
check('the same total again changes nothing', r.status === 200 && r.json?.changed === false, r.text);

r = await call('POST', '/api/owner-close/lock', { month: MONTH, stage: 'income', unitIds: [UNIT] });
check('the month\'s income is locked for the unit', r.status < 300, r.text);
r = await change(RES, { grossBookingValue: 16000 });
check('a locked month: saved, with the notice', r.status === 200 && r.json?.changed === true && /lock/i.test(r.json?.notice ?? ''), r.text);
check('the locked month keeps RM 150.00 on the Unit report', (await income()) === 15000, String(await income()));
r = await call('POST', '/api/owner-close/unlock', { month: MONTH, stage: 'income', unitIds: [UNIT], reason: 'Guest total check' });
check('unlocked again', r.status < 300, r.text);

r = await change(OTA_RES, { grossBookingValue: 1000 });
check('a booking site\'s total is refused', r.status === 409 && r.json?.error?.code === 'OTA_LOCKED' && (await row(OTA_RES)).gross === 30000, r.text);
check('the drawer does not offer it there', (await drawer(OTA_RES))?.can?.changeAmount === false);
r = await change(OWNER_STAY, { grossBookingValue: 1000 });
check('an owner stay is refused', r.status === 409 && (await row(OWNER_STAY)).gross === 0, r.text);
r = await change(CANCELLED, { grossBookingValue: 1000 });
check('a cancelled reservation is refused', r.status === 409 && (await row(CANCELLED)).gross === 20000, r.text);
check('the drawer does not offer it on a cancelled one', (await drawer(CANCELLED))?.can?.changeAmount === false);
r = await change(RES, { grossBookingValue: -100 });
check('a negative total is refused', r.status === 422 && (await row(RES)).gross === 16000, r.text);
r = await change(RES, {});
check('a missing total is refused', r.status === 422, r.text);
r = await change(RES, { grossBookingValue: 1000 }, 'housekeeper');
check('a cleaner is refused', r.status === 403 && (await row(RES)).gross === 16000, r.text);
r = await change(RES, { grossBookingValue: 1000 }, 'finance_admin');
check('Finance (view only on Reservations) is refused', r.status === 403 && (await row(RES)).gross === 16000, r.text);
check('and the drawer does not offer it to Finance', (await drawer(RES, 'finance_admin'))?.can?.changeAmount === false);

done();
