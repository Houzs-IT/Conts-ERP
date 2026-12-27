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

const day = (today, n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Fills the empty copy. `hashes`: { office, cleaner, technician }, each a stored password form or NOT_SET. */
export async function seed(tx, hashes, today, { future = 150, past = 45 } = {}) {
  await tx.unsafe('set local search_path = review');
  const now = new Date().toISOString();
  const insert = async (table, rows) => { if (rows.length) await tx`insert into ${tx(table)} ${tx(rows)}`; };
  const stamp = { created_at: now, updated_at: now };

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
  const employee = { status: 'active', join_date: day(today, -400), pay_basis: 'monthly', basic_salary_sen: 180000, ...stamp };
  await insert('employees', [
    { id: 'rv-employee-1', cleaner_id: 'rv-cleaner-1', technician_id: null, ...employee },
    { id: 'rv-employee-2', cleaner_id: null, technician_id: 'rv-technician-1', ...employee },
  ]);

  await insert('settings', [
    ['company.legalName', 'Demo Stays Sdn Bhd'], ['company.address', '1 Example Road, Kuala Lumpur'], ['company.supportEmail', 'support@example.com'],
    ['company.supportPhone', '+60 10-000 0000'], ['ops.check_in', '15:00'], ['ops.check_out', '11:00'],
  ].map(([key, value]) => ({ key, value, updated_at: now })));

  await insert('properties', PROPERTIES.map(([id, name, address_line, city, state]) => ({ id, name, address_line, city, state, ...stamp })));
  await insert('owners', OWNERS.map(([id, name], i) => ({ id, display_name: name, legal_name: name, email: `owner${i + 1}@example.com`, phone: '+60 10-000 0000', default_management_fee_pct: 20, ...stamp })));
  const units = Array.from({ length: 8 }, (_, i) => ({
    id: `rv-unit-${i + 1}`, property_id: PROPERTIES[i % 2][0], owner_id: OWNERS[i % 3][0], unit_number: `${i % 2 ? 'B' : 'A'}-${10 + i}-0${(i % 4) + 1}`,
    unit_code: null, bedrooms: 1 + (i % 3), bathrooms: 1 + (i % 2), max_guests: 2 + 2 * (i % 3), readiness: ['ready', 'occupied', 'dirty', 'ready'][i % 4],
    base_rate: 18000 + 3000 * (i % 4), is_listed: 1, ...stamp,
  }));
  await insert('units', units);
  await insert('owner_contracts', units.map((u, i) => ({ id: `rv-contract-${i + 1}`, owner_id: u.owner_id, unit_id: u.id, management_fee_pct: 20, starts_on: day(today, -300), model: 'management', revenue_model: 'management', created_at: now })));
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
        assignee_id: mine ? CLEANER.id : null, cleaner_id: mine ? 'rv-cleaner-1' : null, scheduled_for: `${checkOut}T11:00:00+08:00`, due_at: `${checkOut}T15:00:00+08:00`,
        completed_at: done ? `${checkOut}T13:00:00+08:00` : null, completed_by: done ? CLEANER.id : null, requires_photo: 0, ...stamp,
      });
      if (mine) links.push({ id: `rv-link-${taskId}`, task_id: taskId, cleaner_id: 'rv-cleaner-1', user_id: CLEANER.id, position: 0, assigned_at: now });
    }
  });
  await insert('reservations', reservations);
  await insert('tasks', tasks);
  await insert('task_cleaners', links);

  const repair = (n, unit, title, category, state, mine, extra = {}) => ({
    id: `rv-repair-${n}`, unit_id: unit, title, category, state, source: 'staff', reported_at: now, detail: 'Invented for the store review.',
    assignee_kind: mine ? 'in_house' : null, assignee_user_id: mine ? TECHNICIAN.id : null, technician_id: mine ? 'rv-technician-1' : null,
    vendor_name: mine ? TECHNICIAN.name : null, ...stamp, ...extra,
  });
  await insert('maintenance_issues', [
    repair(1, 'rv-unit-1', 'Kitchen tap is dripping', 'plumbing', 'assigned', true),
    repair(2, 'rv-unit-2', 'Bedroom air conditioner is not cold', 'aircon', 'assigned', true),
    repair(3, 'rv-unit-3', 'Balcony light does not switch on', 'electrical', 'open', false),
    repair(4, 'rv-unit-4', 'Wardrobe door hinge is loose', 'furniture', 'resolved', true, { resolved_at: now }),
  ]);
  await insert('expenses', units.slice(0, 6).map((u, i) => ({
    id: `rv-expense-${i + 1}`, unit_id: u.id, category: ['electricity', 'water', 'internet'][i % 3], description: 'Sample monthly bill',
    amount: 4500 + i * 900, incurred_on: day(today, -10), deduct_month: today.slice(0, 7), charge_to: 'owner', created_at: now,
  })));
  await insert('reviews', Array.from({ length: 6 }, (_, i) => ({
    id: `rv-review-${i + 1}`, unit_id: units[i].id, channel: CHANNELS[i % 3], rating: 4 + (i % 2), comment: 'Sample review text for the store review.',
    reviewed_at: `${day(today, -3 - i)}T10:00:00.000Z`, guest_name: GUESTS[i],
  })));
  await insert('message_threads', [{ id: 'rv-thread-1', guest_id: 'rv-guest-1', unit_id: 'rv-unit-1', guest_name: GUESTS[0], channel: 'airbnb', subject: 'Arrival time', is_read: 0, last_message_at: now }]);
  await insert('messages', [{ id: 'rv-message-1', thread_id: 'rv-thread-1', direction: 'inbound', body: 'Sample message: may we arrive at five?', sent_at: now, is_automated: 0 }]);
  return { units: units.length, reservations: reservations.length, tasks: tasks.length };
}
