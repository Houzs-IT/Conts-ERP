import { type Env, all, run, json, fail, audit, nowIso } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { checkPhone } from '../../_lib/validate';
import { LEGACY_2FA_ROLES, departmentsForLegacyRoles, legacyRolesIncludeOwners, parseList, type DepartmentRef } from '../../_lib/twoStepLegacy';
import { isKind } from '../../_lib/access';
import { COMPANY_DEFAULTS } from '../../_lib/letterhead';
import { DEFAULT_MONTHLY_TERMS, DEFAULT_YEAR_TERMS } from '../../_lib/ownerReport';

const MANAGE = ['management'];

type Field = { def: string | number | boolean; legacy?: string; kind: 'text' | 'longtext' | 'email' | 'phone' | 'choice' | 'number' | 'bool' | 'time' | 'roles' | 'departments'; min?: number; max?: number; integer?: boolean; options?: string[]; required?: boolean };

const SPEC: Record<string, Record<string, Field>> = {
  company: {
    legalName: { def: 'The Conts Sdn. Bhd.', legacy: 'org.legal_name', kind: 'text', required: true },
    companyNumber: { def: '202301027399 (1521322-V)', legacy: 'org.company_number', kind: 'text', required: true },
    address: { def: COMPANY_DEFAULTS.address, legacy: 'org.address', kind: 'longtext' },
    supportPhone: { def: COMPANY_DEFAULTS.phone, legacy: 'org.support_phone', kind: 'phone' },
    supportEmail: { def: COMPANY_DEFAULTS.email, kind: 'email' },
  },
  locale: {
    managementFeePct: { def: 25, legacy: 'finance.default_fee_pct', kind: 'number', min: 0, max: 100 },
    airbnbCommission: { def: 15, kind: 'number', min: 0, max: 50 },
    bookingComCommission: { def: 15, kind: 'number', min: 0, max: 50 },
    agodaCommission: { def: 18, kind: 'number', min: 0, max: 50 },
    airbnbUplift: { def: 12, kind: 'number', min: 0, max: 100 },
    bookingComUplift: { def: 18, kind: 'number', min: 0, max: 100 },
    agodaUplift: { def: 16, kind: 'number', min: 0, max: 100 },
  },
  operations: {
    checkIn: { def: '15:00', legacy: 'ops.check_in', kind: 'time' },
    checkOut: { def: '11:00', legacy: 'ops.check_out', kind: 'time' },
    maintenanceApprovalThreshold: { def: 30000, kind: 'number', min: 0, max: 10_000_000, integer: true },
    cleaningPriceStandard: { def: 8000, kind: 'number', min: 0, max: 1_000_000, integer: true },
    cleaningPriceDeep: { def: 13800, kind: 'number', min: 0, max: 1_000_000, integer: true },
  },
  report: {
    paymentTerms: { def: '7th every month', kind: 'text', required: true },
    monthlyTerms: { def: DEFAULT_MONTHLY_TERMS, kind: 'longtext' },
    yearTerms: { def: DEFAULT_YEAR_TERMS, kind: 'longtext' },
    miscChargeMonthly: { def: 10000, kind: 'number', min: 0, max: 10_000_000, integer: true },
  },
  // Maker-checker (functions/_lib/approvals.ts), off unless enabled (owner, 11 Oct 2026). Limits in sen: with it on, an
  // expense above expenseThreshold waits for approval; a finance admin may approve requests below financeAdminLimit,
  // management any amount. Defaults match APPROVAL_DEFAULTS.
  approvals: {
    enabled: { def: false, kind: 'bool' },
    expenseThreshold: { def: 50000, kind: 'number', min: 0, max: 100_000_000, integer: true },
    financeAdminLimit: { def: 200000, kind: 'number', min: 0, max: 100_000_000, integer: true },
  },
  security: {
    staffInactivityTimeoutMins: { def: 10080, kind: 'number', min: 15, max: 43200 },
    ownerInactivityTimeoutMins: { def: 480, kind: 'number', min: 15, max: 43200 },
    absoluteTimeoutHours: { def: 720, kind: 'number', min: 1, max: 720 },
    lockoutAttempts: { def: 5, kind: 'number', min: 3, max: 10, integer: true },
    lockoutMinutes: { def: 15, kind: 'number', min: 1, max: 120, integer: true },
    // Comma-separated department ids that must use two-step sign-in (functions/_lib/auth.ts twoStepRequired).
    require2faDepartments: { def: '', kind: 'departments' },
    // Owners have no department, so they are switched on here (functions/_lib/auth.ts twoStepRequired).
    require2faOwners: { def: false, kind: 'bool' },
    require2faRoles: { def: '', kind: 'roles' },
  },
};

function decode(f: Field, raw: string | undefined) {
  if (raw === undefined) return f.def;
  if (f.kind === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : f.def; }
  if (f.kind === 'bool') return raw === 'true';
  return raw;
}

function problem(f: Field, v: unknown): string | null {
  if (f.kind === 'number' && f.integer && !Number.isInteger(v)) return 'Enter a whole number.';
  if (f.kind === 'number') return typeof v === 'number' && Number.isFinite(v) && v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity) ? null : `Enter a number from ${f.min} to ${f.max}.`;
  if (f.kind === 'bool') return typeof v === 'boolean' ? null : 'Choose on or off.';
  if (f.kind === 'departments') return typeof v === 'string' && v.split(',').filter(Boolean).every(id => /^[0-9a-zA-Z-]{1,64}$/.test(id)) ? null : 'Pick departments from the list.';
  if (f.kind === 'roles') return typeof v === 'string' && v.split(',').filter(Boolean).every(r => LEGACY_2FA_ROLES.includes(r)) ? null : 'Pick roles from the list.';
  if (typeof v !== 'string' || v.length > (f.kind === 'longtext' ? 4000 : 300)) return f.kind === 'longtext' ? 'Keep it under 4,000 characters.' : 'Enter text.';
  if (f.required && v.trim() === '') return 'This cannot be empty.';
  if (f.kind === 'choice') return f.options!.includes(v) ? null : 'Pick one of the options.';
  if (f.kind === 'time') return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? null : 'Enter a time as HH:MM.';
  if (f.kind === 'phone') { const fields: Record<string, string> = {}; checkPhone(fields, 'v', v); return fields.v ?? null; }
  if (f.kind === 'email') return v === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? null : 'Enter a valid email or leave it blank.';
  return null;
}

async function legacyDepartments(env: Env, roles: string[]): Promise<string> {
  const rows = await all<{ id: string; name: string; kind: string }>(env, 'SELECT id, name, kind FROM departments ORDER BY sort, lower(name)');
  const departments: DepartmentRef[] = rows.flatMap(r => (isKind(r.kind) ? [{ id: r.id, name: r.name, kind: r.kind }] : []));
  return departmentsForLegacyRoles(roles, departments).join(',');
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Settings are visible to operations, finance and management.', 403);

  const rows = await all<{ key: string; value: string }>(env, 'SELECT key, value FROM settings');
  const map = new Map(rows.map(r => [r.key, r.value]));
  const out: Record<string, Record<string, unknown>> = {};
  for (const [section, fields] of Object.entries(SPEC)) {
    out[section] = {};
    for (const [name, f] of Object.entries(fields)) out[section][name] = decode(f, map.get(`${section}.${name}`) ?? (f.legacy ? map.get(f.legacy) : undefined));
  }
  const oldRoles = parseList(map.get('security.require2faRoles'));
  if (!map.has('security.require2faDepartments') && oldRoles.length) out.security.require2faDepartments = await legacyDepartments(env, oldRoles);
  if (!map.has('security.require2faOwners') && oldRoles.length) out.security.require2faOwners = legacyRolesIncludeOwners(oldRoles);
  return json({ generatedAt: nowIso(), ...out });
};

/** PUT /api/settings { section: { field: value } } — management only. Every field is checked; every change is audited. */
export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!MANAGE.includes(session.role)) return fail('FORBIDDEN', 'Only management can change organisation settings.', 403);

  const b = await request.json<Record<string, Record<string, unknown>>>().catch(() => null);
  if (!b || typeof b !== 'object') return fail('VALIDATION', 'Nothing to save.', 422);

  const writes: [string, string][] = [];
  const fields: Record<string, string> = {};
  for (const [section, values] of Object.entries(b)) {
    const spec = SPEC[section];
    if (!spec || typeof values !== 'object' || values === null) return fail('VALIDATION', `Unknown settings section "${section}".`, 422);
    for (const [name, v] of Object.entries(values)) {
      const key = `${section}.${name}`, f = spec[name];
      const bad = f ? problem(f, v) : 'Unknown setting.';
      if (bad) fields[key] = bad; else writes.push([key, String(v)]);
    }
  }
  const departments = writes.find(([k]) => k === 'security.require2faDepartments')?.[1].split(',').filter(Boolean) ?? [];
  if (departments.length) {
    const known = await all<{ id: string }>(env, 'SELECT id FROM departments WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))', JSON.stringify(departments));
    if (known.length !== new Set(departments).size) fields['security.require2faDepartments'] = 'Pick departments from the list.';
  }
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the highlighted settings.', 422, fields);
  if (!writes.length) return fail('VALIDATION', 'Nothing to save.', 422);

  const now = nowIso();
  for (const [key, value] of writes) {
    await run(env, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', key, value, now);
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'settings.update', entityTable: 'settings', entityId: 'organisation', after: Object.fromEntries(writes) });
  return json({ ok: true, saved: writes.length });
};
