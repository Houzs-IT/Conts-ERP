import { useMemo, useState, type ReactNode } from 'react';
import { StatusBadge } from '../../components/StatusBadge';
import { Button } from '../../components/Button';
import Icon from '../../components/Icon';
import { StaleBanner } from '../../components/DataState';
import { DataTable, type Column } from '../../components/DataTable';
import { Modal } from '../../components/Modal';
import { ChoiceChips } from '../../components/ChoiceChips';
import { ListToolbar } from '../../components/ListToolbar';
import { RowActions, type RowAction } from '../../components/RowActions';
import { Field } from '../../components/Field';
import { Select } from '../../components/Select';
import { FormSection } from '../../components/Card';
import { MoneyInput, NumberInput, DateField, PhoneInput, phoneProblem } from '../../components/inputs';
import { useToast } from '../../components/Toast';
import { useConfirm } from '../../components/ConfirmDialog';
import { AccessModal, type AccessTarget } from './AccessModal';
import { accessTargetOf, departmentNamesOf, departmentsOf, RENOVATION_ACCESS_API, ROSTER, type Dept } from './employeeAccess';
import { useApi } from '../../lib/useApi';
import { api, ApiFailure, notifyFailure } from '../../lib/api';
import { mayRun, mayWork } from '../../lib/areaAccess';
import { useSession } from '../../lib/session';
import { rm, todayMyt } from '../../lib/format';
import {
  EMPLOYEE_DEFAULTS, POSITION_LABEL, MALAYSIAN_BANKS, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, TAX_RESIDENCIES, TAX_RESIDENCY_LABEL,
  TAX_CATEGORIES, TAX_CATEGORY_LABEL, EMPLOYEE_STATUSES, EMPLOYEE_STATUS_LABEL, RENOVATION_LABEL, isEmployeeStatus, type Employee, type EmployeeInput,
  type RenovationBrand,
} from '../../../functions/_lib/hrFields';

/* ------------------------------------------------------------------ *
 * HR > Employees > Employee Master: Hookka's Employee Master for the
 * in-house cleaners and technicians (owner, 26 Oct 2026): its columns,
 * Add employee and its employee form, in The Conts' own look. No IC or
 * passport number is asked for. A person's department is the roster they
 * are on (Cleaning, Maintenance); adding one here puts them on it.
 * ------------------------------------------------------------------ */

const STATUTORY: { key: 'epfEnabled' | 'socsoEnabled' | 'eisEnabled' | 'pcbEnabled'; label: string; hint: string }[] = [
  { key: 'epfEnabled', label: 'EPF', hint: 'KWSP retirement savings' },
  { key: 'socsoEnabled', label: 'SOCSO', hint: 'PERKESO injury cover' },
  { key: 'eisEnabled', label: 'EIS', hint: 'Employment insurance' },
  { key: 'pcbEnabled', label: 'PCB', hint: 'Monthly tax deduction' },
];

const DEPARTMENT_FILTER_NAME: Record<Dept, string> = { cleaning: 'Cleaning', maintenance: 'Maintenance', renovation: RENOVATION_LABEL };
const isDept = (value: string): value is Dept => Object.hasOwn(DEPARTMENT_FILTER_NAME, value);
const isInAnyDepartment = (e: Employee, picked: ReadonlySet<string>): boolean =>
  [...picked].filter(isDept).some(department => departmentNamesOf(e).includes(DEPARTMENT_FILTER_NAME[department]));
const payLabelOf = (e: Employee): string => (e.payBasis === 'daily' ? `${rm(e.dailyRateSen)} / day` : rm(e.basicSalarySen));
function statusOf(e: Employee): { label: string; tone: 'success' | 'neutral' | 'warning' } {
  if (e.status === 'resigned') return { label: 'Resigned', tone: 'neutral' };
  if (e.status === 'test') return { label: 'Test', tone: 'neutral' };
  if (!e.isActive) return { label: 'Switched off', tone: 'warning' };
  return { label: 'Active', tone: 'success' };
}

interface NewSignIn { name: string; phone: string | null; employeeId: string; pin: string }

export default function EmployeesTab({ onPinReset }: { onPinReset?: () => void }) {
  const { data, loading, error, reload } = useApi<{ data: Employee[] }>('/employees/master');
  const { user } = useSession();
  const mayEdit = mayWork(user, 'hr');
  // Same rules as the roster routes: Cleaning or Maintenance to switch someone off, Full on Today (operations) to give app access.
  const mayRoster = mayWork(user, 'cleaning') || mayWork(user, 'maintenance');
  const mayGrant = mayRun(user, 'operations');
  const [confirmDialog, ask] = useConfirm();
  const toast = useToast();
  const [access, setAccess] = useState<AccessTarget | null>(null);
  const [form, setForm] = useState<{ person: Employee | null } | null>(null);
  const [given, setGiven] = useState<NewSignIn | null>(null);
  const [query, setQuery] = useState('');
  const [columnFiltersSlot, setColumnFiltersSlot] = useState<HTMLElement | null>(null);
  const people = data?.data ?? [];
  const needle = query.trim().toLowerCase();
  const visiblePeople = needle
    ? people.filter(e => [e.name, e.employeeId, departmentsOf(e), e.brandName, POSITION_LABEL[e.position]].join(' ').toLowerCase().includes(needle))
    : people;

  const columns = useMemo<Column<Employee>[]>(() => [
    { key: 'empNo', label: 'Emp No', value: e => e.employeeId, filter: false, width: 100 },
    { key: 'name', label: 'Name', value: e => e.name, filter: false, hideable: false, width: 170, render: e => <span className="font-semibold">{e.name}</span> },
    // param 'dept' keeps the links main and older bookmarks use (?dept=cleaning).
    { key: 'departments', label: 'Department', value: departmentsOf, width: 140, filterMatch: isInAnyDepartment,
      filter: { kind: 'select', param: 'dept', multi: true, options: DEPARTMENTS.map(({ value }) => ({ value, label: DEPARTMENT_FILTER_NAME[value] })) } },
    { key: 'brand', label: 'Brand', value: e => e.brandName, filter: { kind: 'select' }, width: 130 },
    { key: 'position', label: 'Position', value: e => POSITION_LABEL[e.position], filter: { kind: 'select' }, width: 104 },
    { key: 'status', label: 'Status', type: 'status', value: e => statusOf(e).label, status: statusOf, width: 120 },
    { key: 'basic', label: 'Basic Salary', type: 'money', value: e => (e.payBasis === 'daily' ? null : e.basicSalarySen), width: 140,
      exportValue: e => (e.payBasis === 'daily' ? e.dailyRateSen : e.basicSalarySen),
      filter: { kind: 'number', hint: 'Monthly salary. Staff on a daily rate are left out.' },
      render: payLabelOf },
    { key: 'go', label: '', noExport: true, sortable: false, filter: false, width: 440, align: 'right', render: e => actions(e) },
  ], [mayEdit, mayRoster, mayGrant]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The roster entries a person is on: one per department, sharing a login when both. Switching off leaves alone a
   *  department already switched off on its own. */
  const rosterEntries = (e: Employee): { api: string; id: string }[] => [
    ...(e.cleanerId && (!e.isActive || e.cleanerActive) ? [{ api: ROSTER.cleaning, id: e.cleanerId }] : []),
    ...(e.technicianId && (!e.isActive || e.technicianActive) ? [{ api: ROSTER.maintenance, id: e.technicianId }] : []),
    ...(e.renovatorId ? [{ api: RENOVATION_ACCESS_API, id: e.renovatorId }] : []),
  ];

  async function toggleActive(e: Employee) {
    if (e.isActive && await ask({ title: `Switch off ${e.name}?`, body: 'They come off the assign pickers, so no new jobs can go to them, and their app login stops. Jobs already assigned stay as they are. You can switch them back on at any time.', confirmLabel: 'Switch off', danger: true }) === null) return;
    try {
      for (const r of rosterEntries(e)) await api.patch(`${r.api}/${r.id}`, { isActive: !e.isActive });
      toast({ tone: e.isActive ? 'warning' : 'success', title: e.isActive ? `${e.name} switched off.` : `${e.name} switched on.`, body: e.isActive ? 'No new jobs can go to them.' : 'They can be given jobs again.' });
    } catch (err) { notifyFailure(err); }
    reload();
  }

  function rowActionsOf(e: Employee): RowAction[] {
    const canSwitch = e.renovatorId ? mayEdit : mayRoster;
    return [
      ...(mayGrant && e.isActive ? [{ key: 'access', label: e.employeeId ? 'Reset PIN' : 'Give app access', icon: 'KeyRound', run: () => setAccess(accessTargetOf(e)) }] : []),
      ...(mayEdit ? [{ key: 'edit', label: 'Edit', icon: 'Pencil', run: () => setForm({ person: e }) }] : []),
      ...(canSwitch
        ? [{ key: 'switch', label: e.isActive ? 'Switch off' : 'Switch on', icon: e.isActive ? 'UserMinus' : 'UserCheck', danger: e.isActive, run: () => { void toggleActive(e); } }]
        : []),
      ...(mayEdit ? [{ key: 'delete', label: 'Delete', icon: 'Trash2', danger: true, run: () => { void deletePerson(e); } }] : []),
    ];
  }

  async function deletePerson(e: Employee) {
    const isConfirmed = await ask({
      title: `Delete ${e.name}?`,
      body: 'This removes their employee record and app login for good and cannot be undone. It only works for someone who has never signed in to the app and has no jobs or pay records; for anyone else, set them to Resigned or switch them off.',
      confirmLabel: 'Delete employee', danger: true,
    }) !== null;
    if (!isConfirmed) return;
    try {
      await api.del('/employees', { cleanerId: e.cleanerId, technicianId: e.technicianId, renovatorId: e.renovatorId });
      toast({ tone: 'success', title: `${e.name} deleted.` });
    } catch (err) { notifyFailure(err); }
    reload();
  }

  function actions(e: Employee): ReactNode {
    // The row itself opens the form, so a click or Enter on a button here must not reach it. In the table the
    // buttons are icons with their name as a tooltip until the table is wide enough for the words, so the row stays
    // one line and the buttons stay in view.
    return (
      <span className="flex gap-[7px] items-center flex-nowrap justify-end whitespace-nowrap" onClick={ev => ev.stopPropagation()} onKeyDown={ev => ev.stopPropagation()}>
        {rowActionsOf(e).map(action => (
          <Button key={action.key} size="sm" variant="tertiary" title={action.label} icon={<Icon name={action.icon} size="sm" />} onClick={action.run}>
            <span className="@max-[1500px]/dt:sr-only">{action.label}</span>
          </Button>
        ))}
      </span>
    );
  }

  return (
    <>
      {confirmDialog}
      {error && <StaleBanner message={`Showing the last list we have. ${error}`} onRetry={reload} />}

      <DataTable<Employee>
        id="employees" columns={columns} rows={loading && people.length === 0 ? null : visiblePeople}
        defaultSort="empNo:asc" filtered={!!needle} onClearFilters={() => setQuery('')}
        inlineFiltersTarget={columnFiltersSlot}
        toolbar={<ListToolbar bare className="w-full" after={<span ref={setColumnFiltersSlot} className="contents" />}
          search={{ value: query, onChange: setQuery, placeholder: 'Name or employee ID', label: 'Search employees' }} />}
        rowKey={e => e.cleanerId ?? e.technicianId ?? e.renovatorId ?? e.name} pageSize={0} noun={['employee', 'employees']} exportName="employee-master"
        rowTone={e => (e.status !== 'active' || !e.isActive ? 'muted' : null)}
        onRowClick={mayEdit ? e => setForm({ person: e }) : undefined}
        header={
          <div className="pt-5 pb-3 px-5 max-md:px-4 max-md:pt-4 flex items-center justify-between gap-3 [border-bottom:1px_solid_var(--color-line-soft)]">
            <span className="flex flex-col gap-0.5 min-w-0">
              <span className="text-heading font-bold tracking-[-0.005em]">Employee Master</span>
              <span className="text-meta text-muted-ink max-md:hidden">The company's own cleaners, technicians and Renovation staff. Open a person for their pay, bank and statutory details.</span>
            </span>
            {mayEdit && <Button size="sm" variant="primary" className="shrink-0" icon={<Icon name="UserPlus" size="sm" />} onClick={() => setForm({ person: null })}>Add employee</Button>}
          </div>
        }
        empty={{ title: 'No employees yet.', body: 'Add the first cleaner, technician or Renovation employee.', action: mayEdit ? { label: 'Add employee', onClick: () => setForm({ person: null }) } : undefined }}
        renderCard={e => (
          <span className="flex flex-col gap-1 min-w-0">
            <span className="flex items-start gap-2">
              <span className="flex-1 min-w-0 text-heading font-semibold [overflow-wrap:anywhere]">{e.name}</span>
              {rowActionsOf(e).length > 0 && <span className="-my-3 -mr-2"><RowActions name={e.name} items={rowActionsOf(e)} /></span>}
            </span>
            <span className="text-copy text-muted-ink [overflow-wrap:anywhere]">{[e.employeeId, departmentsOf(e), e.brandName].filter(Boolean).join(' · ')}</span>
            <span className="flex items-center justify-between gap-3 mt-1">
              <StatusBadge tone={statusOf(e).tone} label={statusOf(e).label} size="sm" />
              <span className="text-heading font-semibold tabular-nums whitespace-nowrap">{payLabelOf(e)}</span>
            </span>
          </span>
        )}
      />

      {form && (
        <EmployeeForm person={form.person} onClose={() => setForm(null)}
          onSaved={g => { setForm(null); if (g) setGiven(g); reload(); }} />
      )}
      {access && <AccessModal target={access} onClose={() => setAccess(null)} onDone={() => { reload(); onPinReset?.(); }} />}
      {given && (
        <AccessModal target={{ id: '', name: given.name, phone: given.phone, employeeId: given.employeeId, rosterApi: '', appNote: '' }} given0={given}
          onClose={() => setGiven(null)} onDone={reload} />
      )}
    </>
  );
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEPARTMENTS: { value: Dept; label: string }[] = [
  { value: 'cleaning', label: 'Cleaning' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'renovation', label: RENOVATION_LABEL },
];
const MOVE_NOTE: Record<Dept, string> = {
  cleaning: 'Saving moves them to Cleaning. Their app opens on cleaning jobs from the next time it loads.',
  maintenance: 'Saving moves them to Maintenance. Their app opens on repair jobs from the next time it loads.',
  renovation: `Saving moves them to ${RENOVATION_LABEL} with the pay below. Their old entry is switched off and keeps its pay history. Their employee no and PIN stay; they sign in again.`,
};

/**
 * Add or edit one employee. Adding puts them on the roster of the department picked and, when asked, gives them app
 * access. Moving them to the other department switches the old roster entry off; the app login moves with them, so it
 * must exist first. Name and phone live on the roster and are saved there; everything else is the HR record.
 */
function EmployeeForm({ person, onClose, onSaved }: {
  person: Employee | null; onClose: () => void; onSaved: (given: NewSignIn | null) => void;
}) {
  const toast = useToast();
  const { user } = useSession();
  const mayGrant = mayRun(user, 'operations');
  const creating = !person;
  const start: EmployeeInput = person ?? EMPLOYEE_DEFAULTS;
  const [d, setD] = useState<EmployeeInput>(() => {
    if (!person) return { ...EMPLOYEE_DEFAULTS, joinDate: todayMyt() };
    const { id: _id, cleanerId: _c, technicianId: _t, renovatorId: _r, name: _n, phone: _p, email: _m, employeeId: _e, isActive: _a, cleanerActive: _ca, technicianActive: _ta, userId: _u, ...record } = person;
    return record;
  });
  const [name, setName] = useState(person?.name ?? '');
  const [phone, setPhone] = useState(person?.phone ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const isOnBoth = !!person?.cleanerActive && !!person.technicianActive;
  const wasDept: Dept | null = person?.renovatorId ? 'renovation'
    : person?.cleanerActive === person?.technicianActive ? null : person?.cleanerActive ? 'cleaning' : 'maintenance';
  const [dept, setDept] = useState<Dept | null>(person ? wasDept : 'cleaning');
  const brands = useApi<{ data: RenovationBrand[] }>(dept === 'renovation' ? '/employees/renovation-brands' : null);
  const [brandId, setBrandId] = useState(person?.brandId == null ? '' : String(person.brandId));
  // Changing a department changes the roster, which is Cleaning's or Maintenance's to run (as Switch off is).
  const mayRoster = mayWork(user, 'cleaning') || mayWork(user, 'maintenance');
  const [giveAccess, setGiveAccess] = useState(mayGrant);
  const [salaryFrom, setSalaryFrom] = useState(`${todayMyt().slice(0, 7)}-01`);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof EmployeeInput>(k: K, v: EmployeeInput[K]) => setD(p => ({ ...p, [k]: v }));
  const daily = d.payBasis === 'daily';
  const salaryChanged = !creating && !daily && d.basicSalarySen > 0 && d.basicSalarySen !== start.basicSalarySen;
  const canHaveEmail = creating ? giveAccess : !!person.userId;
  const typedEmail = email.trim();
  // Saving someone as Resigned asks whether their app sign-in goes too, ticked at first.
  const [switchOffToo, setSwitchOffToo] = useState(true);
  const resigning = !!person && person.status === 'active' && d.status === 'resigned';
  const canSwitchOff = resigning && person.isActive && !!person.userId && (!!person.renovatorId || mayRoster);

  async function switchOffSignIn(ids: { cleanerId: string | null; technicianId: string | null; renovatorId: string | null }): Promise<void> {
    if (!canSwitchOff || !switchOffToo) return;
    const entries = [
      ...(ids.cleanerId ? [{ api: ROSTER.cleaning, id: ids.cleanerId }] : []),
      ...(ids.technicianId ? [{ api: ROSTER.maintenance, id: ids.technicianId }] : []),
      ...(ids.renovatorId ? [{ api: RENOVATION_ACCESS_API, id: ids.renovatorId }] : []),
    ];
    try {
      for (const r of entries) await api.patch(`${r.api}/${r.id}`, { isActive: false });
    } catch {
      toast({ tone: 'warning', title: 'Saved, but their app sign-in is still on.', body: 'Use Switch off on the list.' });
    }
  }

  async function saveEmailAfterAccess(body: Record<string, unknown>): Promise<void> {
    try {
      await api.put('/employees', { ...body, email: typedEmail });
    } catch (e) {
      const reason = e instanceof ApiFailure && e.fields?.email ? e.fields.email : 'Open them and add it again.';
      toast({ tone: 'warning', title: 'Employee added without the email.', body: reason });
    }
  }

  async function save() {
    const problems: Record<string, string> = {};
    if (!name.trim()) problems.name = 'Enter their name.';
    const phoneError = phone.trim() ? phoneProblem(phone) : null;
    if (phoneError) problems.phone = phoneError;
    if (canHaveEmail && typedEmail && !EMAIL_SHAPE.test(typedEmail)) problems.email = 'Enter a valid email address, or leave it empty.';
    if (creating && !dept) problems.departments = 'Pick a department.';
    if (dept === 'renovation' && !brandId) problems.brandId = 'Pick The Conts or Dream Crafter.';
    const deptChanged = !!person && mayRoster && dept !== null && dept !== wasDept;
    const isNewRoster = !!person && !(dept === 'cleaning' ? person.cleanerId : person.technicianId);
    if (deptChanged && dept !== 'renovation' && isNewRoster && !person?.userId) problems.departments = 'Moving them needs their app login: use Give app access on the list first, then move them.';
    if (Object.keys(problems).length) { setErrors(problems); return; }
    setBusy(true);
    setErrors({});
    try {
      let cleanerId = person?.cleanerId ?? null, technicianId = person?.technicianId ?? null;
      let given: NewSignIn | null = null;
      const roster = { name: name.trim(), phone: phone.trim() || null };
      if (dept === 'renovation') {
        const renovationBody = { ...d, ...roster, department: 'renovation', renovatorId: person?.renovatorId ?? null, cleanerId: person?.cleanerId ?? null, technicianId: person?.technicianId ?? null, brandId: Number(brandId) };
        const { data: saved } = await api.put<{ data: Employee }>('/employees', { ...renovationBody, ...(salaryChanged ? { salaryEffectiveFrom: salaryFrom } : {}), ...(!creating && canHaveEmail ? { email: typedEmail } : {}) });
        if (creating && giveAccess && saved.renovatorId) {
          const { employeeId, pin } = await api.post<{ employeeId: string; pin: string }>(`${RENOVATION_ACCESS_API}/${saved.renovatorId}/access`, {});
          given = { name: roster.name, phone: roster.phone, employeeId, pin };
          if (typedEmail) await saveEmailAfterAccess({ ...renovationBody, renovatorId: saved.renovatorId });
        }
        await switchOffSignIn({ cleanerId: person?.cleanerId ?? null, technicianId: person?.technicianId ?? null, renovatorId: person?.renovatorId ?? null });
        toast({ tone: 'success', title: creating ? 'Employee added.' : 'Employee saved.', body: roster.name });
        onSaved(given);
        return;
      }
      if (creating) {
        if (!dept) return;
        const { id } = await api.post<{ id: string }>(ROSTER[dept], { ...roster, employmentType: 'internal', vendorName: null });
        if (dept === 'cleaning') cleanerId = id; else technicianId = id;
        if (giveAccess) {
          const { employeeId, pin } = await api.post<{ employeeId: string; pin: string }>(`${ROSTER[dept]}/${id}/access`, {});
          given = { name: roster.name, phone: roster.phone, employeeId, pin };
        }
      } else {
        // Name and phone are kept on the roster, once per department.
        if (roster.name !== person.name || roster.phone !== person.phone) {
          if (cleanerId) await api.patch(`${ROSTER.cleaning}/${cleanerId}`, { name: roster.name, phone: roster.phone ?? '' });
          if (technicianId) await api.patch(`${ROSTER.maintenance}/${technicianId}`, { name: roster.name, phone: roster.phone ?? '' });
        }
        // Moving: add or switch on the new department first so the shared login is never left with nothing on, then
        // switch the old one off; the login's role follows on that last step.
        if (deptChanged) {
          const entries = [
            { dep: 'cleaning' as const, id: cleanerId, was: person.cleanerActive },
            { dep: 'maintenance' as const, id: technicianId, was: person.technicianActive },
          ];
          for (const { dep, id, was } of entries) {
            if (dep !== dept) continue;
            if (!id) {
              const made = await api.post<{ id: string }>(ROSTER[dep], { ...roster, employmentType: 'internal', vendorName: null, userId: person.userId });
              if (dep === 'cleaning') cleanerId = made.id; else technicianId = made.id;
            } else if (!was) await api.patch(`${ROSTER[dep]}/${id}`, { isActive: true });
          }
          for (const { dep, id, was } of entries) if (id && was && dep !== dept) await api.patch(`${ROSTER[dep]}/${id}`, { isActive: false });
        }
      }
      await api.put('/employees', { ...d, cleanerId, technicianId, ...(salaryChanged ? { salaryEffectiveFrom: salaryFrom } : {}), ...(!creating && canHaveEmail ? { email: typedEmail } : {}) });
      if (creating && given && typedEmail) await saveEmailAfterAccess({ ...d, cleanerId, technicianId });
      await switchOffSignIn({ cleanerId, technicianId, renovatorId: null });
      toast({ tone: 'success', title: creating ? 'Employee added.' : 'Employee saved.', body: roster.name });
      onSaved(given);
    } catch (e) {
      if (e instanceof ApiFailure && e.fields) setErrors(e.fields);
      notifyFailure(e);
    } finally { setBusy(false); }
  }

  return (
    <Modal title={creating ? 'Add employee' : name || 'Employee'} sub={creating ? 'A cleaner, technician or Renovation employee on the company payroll.' : [person.employeeId, departmentsOf(person), POSITION_LABEL[d.position]].filter(Boolean).join(' · ')}
      onClose={onClose} width={640} eyebrow="Employee Master"
      footer={<>
        <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : creating ? 'Add employee' : 'Save'}</Button>
      </>}>
      <div className="flex flex-col gap-[18px]">
        <Section title="Details">
          <Field label="Employee ID" value={person?.employeeId ?? ''} readOnly placeholder={creating ? 'Given with app access' : 'No app access yet'}
            help={creating ? undefined : 'Given with app access: use Give app access on the list.'} />
          <Field label="Name" value={name} onChange={e => setName(e.target.value)} placeholder="Nurul Huda" error={errors.name} />
          <PhoneInput label="Phone" value={phone} onChange={setPhone} error={errors.phone} />
          <Field label="Email (optional)" type="email" inputMode="email" autoComplete="off" value={canHaveEmail ? email : ''} onChange={e => setEmail(e.target.value)}
            placeholder="name@example.com" disabled={!canHaveEmail} error={errors.email}
            help={canHaveEmail ? 'They still sign in with their employee ID and PIN.'
              : creating ? 'Tick Give app access now to add an email.' : 'Give app access first: use Give app access on the list.'} />
          {/* Main's Leader tick as one-tap chips: Leader, or a normal employee; leaving Leader clears the leader allowance. */}
          <div className="sm:col-span-2">
            <ChoiceChips label="Position" value={d.position} help="A leader leads a team and can get the leader allowance."
              options={[{ value: 'employee', label: POSITION_LABEL.employee }, { value: 'leader', label: POSITION_LABEL.leader }]}
              onChange={v => setD(p => ({ ...p, position: v, leaderAllowanceSen: v === 'leader' ? p.leaderAllowanceSen : 0 }))} />
          </div>
          <div className="sm:col-span-2 flex flex-col gap-1.5">
            {creating || (mayRoster && !person.renovatorId) ? (
              <ChoiceChips<Dept> label="Department" required={creating} value={dept ?? ''} onChange={setDept}
                options={DEPARTMENTS.map(({ value, label }) => ({ value, label }))} />
            ) : <span className="text-copy min-h-10 flex items-center">{departmentsOf(person)}</span>}
            {isOnBoth && !dept && <span className="text-meta text-muted-ink">On both now. Pick one to keep: the other is switched off.</span>}
            {!creating && dept && dept !== wasDept && <span className="text-meta text-muted-ink">{MOVE_NOTE[dept]}</span>}
            {errors.departments && <span className="text-meta text-danger">{errors.departments}</span>}
          </div>
          {dept === 'renovation' && (
            <div className="sm:col-span-2 flex flex-col gap-1.5">
              <ChoiceChips label="Brand" required value={brandId} onChange={setBrandId}
                help="The brand they work under. Their projects and claims follow it."
                options={(brands.data?.data ?? []).map(({ id, name }) => ({ value: String(id), label: name }))} />
              {brands.error && <span className="text-meta text-danger">Could not load the brands. {brands.error}</span>}
              {errors.brandId && <span className="text-meta text-danger">{errors.brandId}</span>}
            </div>
          )}
          <ChoiceChips label="Status" value={d.status} onChange={v => set('status', isEmployeeStatus(v) ? v : 'active')}
            options={EMPLOYEE_STATUSES.map(status => ({ value: status, label: EMPLOYEE_STATUS_LABEL[status] }))} />
          <DateField label="Join date" value={d.joinDate ?? ''} onChange={v => set('joinDate', v || null)} error={errors.joinDate} />
          {d.status === 'resigned' && (
            <DateField label="Last working day" value={d.resignedAt ?? ''} onChange={v => set('resignedAt', v || null)} required error={errors.resignedAt} />
          )}
          <Field label="Nationality" value={d.nationality ?? ''} onChange={e => set('nationality', e.target.value)} placeholder="Malaysian" error={errors.nationality} />
          {creating && mayGrant && (
            <label className="sm:col-span-2 flex items-center gap-2.5 min-h-10 cursor-pointer">
              <input type="checkbox" className="size-4 accent-[var(--color-ink)]" checked={giveAccess} onChange={e => setGiveAccess(e.target.checked)} />
              <span className="text-copy">Give app access now (employee ID and first PIN)</span>
            </label>
          )}
        </Section>

        <Section title="Pay">
          <label className="sm:col-span-2 flex items-center gap-2.5 min-h-10 cursor-pointer">
            <input type="checkbox" className="size-4 accent-[var(--color-ink)]" checked={daily} onChange={e => set('payBasis', e.target.checked ? 'daily' : 'monthly')} />
            <span className="text-copy">Paid per day instead of a monthly salary</span>
          </label>
          {daily
            ? <MoneyInput label="Rate per day (RM)" valueSen={d.dailyRateSen || null} onChangeSen={v => set('dailyRateSen', v ?? 0)} error={errors.dailyRateSen} />
            : <MoneyInput label="Basic salary (RM)" valueSen={d.basicSalarySen || null} onChangeSen={v => set('basicSalarySen', v ?? 0)} error={errors.basicSalarySen} />}
          <NumberInput label="Days / month" value={d.workingDaysPerMonth} onChange={v => set('workingDaysPerMonth', v ?? 26)} min={1} max={31} help="The divisor for the day rate." error={errors.workingDaysPerMonth} />
          {salaryChanged && (
            <DateField label="New salary takes effect from" value={salaryFrom} onChange={v => v && setSalaryFrom(v)} required
              help="Months ending on or after this day are paid on the new salary. Approved payslips stay as they are." />
          )}
          <NumberInput label="Hours / day" value={d.workingHoursPerDay} onChange={v => set('workingHoursPerDay', v ?? 8)} decimals={2} min={0.5} max={24}
            help="Their standard day: the overtime line, and what a short day is short of." error={errors.workingHoursPerDay} />
          <NumberInput label="OT multiplier" value={d.otMultiplier} onChange={v => set('otMultiplier', v ?? 1.5)} decimals={2} min={1} max={5} error={errors.otMultiplier} />
          {d.position === 'leader' && (
            <MoneyInput label="Leader allowance (RM)" valueSen={d.leaderAllowanceSen || null} onChangeSen={v => set('leaderAllowanceSen', v ?? 0)}
              help="Each month, less the share of working days missed." error={errors.leaderAllowanceSen} />
          )}
          <MoneyInput label="Eff. allowance (RM)" valueSen={d.efficiencyAllowanceSen || null} onChangeSen={v => set('efficiencyAllowanceSen', v ?? 0)}
            help="Paid once production time is decided." error={errors.efficiencyAllowanceSen} />
          <NumberInput label="Efficiency target %" value={d.efficiencyThresholdPct} onChange={v => set('efficiencyThresholdPct', v ?? 100)} min={0} max={200} error={errors.efficiencyThresholdPct} />
        </Section>

        <Section title="How they are paid">
          <Select label="Method" showLabel size="md" value={d.paymentMethod} onChange={v => set('paymentMethod', PAYMENT_METHODS.find(m => m === v) ?? 'transfer')}
            options={PAYMENT_METHODS.map(m => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))} />
          {d.paymentMethod === 'transfer' && <>
            <Select label="Bank" showLabel size="md" value={d.bankName ?? ''} placeholder="Pick a bank" onChange={v => set('bankName', MALAYSIAN_BANKS.find(b => b === v) ?? null)}
              options={MALAYSIAN_BANKS.map(b => ({ value: b, label: b }))} />
            <Field label="Account number" inputMode="numeric" value={d.bankAccount ?? ''} onChange={e => set('bankAccount', e.target.value)} placeholder="Digits only" error={errors.bankAccount} />
          </>}
        </Section>

        <Section title="Statutory" note="Each one is taken from their pay only when ticked.">
          {STATUTORY.map(s => (
            <label key={s.key} className="flex items-center gap-2.5 min-h-10 cursor-pointer">
              <input type="checkbox" className="size-4 accent-[var(--color-ink)]" checked={d[s.key]} onChange={e => set(s.key, e.target.checked)} />
              <span className="flex flex-col">
                <span className="text-copy font-medium">{s.label}</span>
                <span className="text-meta text-muted-ink">{s.hint}</span>
              </span>
            </label>
          ))}
        </Section>

        {d.pcbEnabled && (
          <Section title="PCB tax declaration" note="Leave a field empty until the employee declares it: PCB is not worked out on a guess.">
            <Select label="Tax residency" showLabel size="md" value={d.taxResidency ?? ''} placeholder="Not declared"
              onChange={v => set('taxResidency', TAX_RESIDENCIES.find(r => r === v) ?? null)}
              options={TAX_RESIDENCIES.map(r => ({ value: r, label: TAX_RESIDENCY_LABEL[r] }))} />
            <Select label="Marital category" showLabel size="md" value={d.taxCategory ?? ''} placeholder="Not declared"
              onChange={v => set('taxCategory', TAX_CATEGORIES.find(c => c === v) ?? null)}
              options={TAX_CATEGORIES.map(c => ({ value: c, label: TAX_CATEGORY_LABEL[c] }))} />
            <MoneyInput label="Child relief a year (RM)" valueSen={d.taxChildReliefSen} onChangeSen={v => set('taxChildReliefSen', v)} placeholder="Not declared" error={errors.taxChildReliefSen} />
          </Section>
        )}

        {errors.form && <p className="m-0 text-meta text-danger">{errors.form}</p>}
        {canSwitchOff ? (
          <label className="flex items-center gap-2.5 min-h-10 cursor-pointer">
            <input type="checkbox" className="size-4 accent-[var(--color-ink)]" checked={switchOffToo} onChange={e => setSwitchOffToo(e.target.checked)} />
            <span className="flex flex-col">
              <span className="text-copy font-medium">Also switch off their app sign-in?</span>
              <span className="text-meta text-muted-ink">They are signed out and get no new jobs. The record is kept.</span>
            </span>
          </label>
        ) : resigning && (
          <p className="m-0 text-meta text-muted-ink">Resigning keeps the record. To stop their app sign-in and new jobs, use Switch off on the list.</p>
        )}
      </div>
    </Modal>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  // The kit's form section (Conts DS v2): small caps title, the note beside it, two columns on a desk.
  return <FormSection title={title} hint={note}>{children}</FormSection>;
}
