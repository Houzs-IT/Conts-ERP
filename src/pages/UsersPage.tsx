import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Card } from '../components/Card';
import PageHeader from '../components/PageHeader';
import { SystemStats } from '../components/SystemStats';
import PermissionsChart from '../components/PermissionsChart';
import UsersSignIns from './UsersSignIns';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/Button';
import { ConfirmDialog, type ConfirmSpec } from '../components/ConfirmDialog';
import { Field } from '../components/Field';
import { PhoneInput, phoneProblem } from '../components/inputs';
import { Select } from '../components/Select';
import { Modal } from '../components/Modal';
import { Drawer } from '../components/Dialog';
import { CloseButton } from '../components/CloseButton';
import { COMPANIES, KIND_NOTE, SIDE_OPTIONS, companiesOf, isFieldKind, sideLabel, useDepartments, type Company } from '../components/permissions/shared';
import { CompanyBadges } from '../components/permissions/CompanyBadges';
import { RoleBadges, type RoleLabel } from '../components/permissions/RoleBadges';
import { ExtraRolesField } from '../components/permissions/ExtraRolesField';
import { Segmented } from '../components/Metric';
import { StaleBanner } from '../components/DataState';
import { DataTable, type Column } from '../components/DataTable';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/useApi';
import { useSession } from '../lib/session';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { count, date, dateTime, plural, personName, initials } from '../lib/format';
import { TONE, cx } from '../lib/design-tokens';
import type { Department, Tone, UserRole, UserSide } from '../lib/types';
import { HistoryDisclosure } from '../components/RecordHistory';
import { RowActions, type RowAction } from '../components/RowActions';
import { deliveryToast } from '../lib/emailDelivery';
import Icon from '../components/Icon';
import { hasRealEmail } from '../lib/pin';
import { isFieldRole } from '../lib/fieldRoles';

/* ------------------------------------------------------------------ *
 * Users and roles — three tabs (routes.json → SYSTEM → UsersPage):
 *   1. Users        — list with department, position and reporting line; invite + edit.
 *   2. Permissions  — three views (components/PermissionsChart): Roles, what each position (or a department's
 *                     default) can do in each area; People, one person's own settings on top of their role; and
 *                     Setup, the managed list of departments and positions.
 *   3. Organisation — the reporting line (manager_id). Explicitly NOT a
 *                     permission source; permissions come from the department, position and the person's own settings.
 *   4. Sign-ins     — management only: every sign-in attempt (UsersSignIns).
 * There is no backend in dev, so every mutation is applied to a local
 * overlay first and the real call is attempted in a swallowed try/catch.
 * ------------------------------------------------------------------ */

// The role is worked out by the server from the department's kind and is shown nowhere. A person's colour comes from
// their department instead: a stable pick from these four, so the same department always looks the same.
const AVATAR_TONES: Tone[] = ['info', 'success', 'warning', 'neutral'];
function avatarTone(u: Pick<Row, 'department' | 'role'>): Tone {
  const name = (u.department ?? '').trim().toLowerCase();
  if (!name) return 'neutral';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

interface Row {
  id: string; fullName: string; email: string; employeeId?: string | null; phone: string | null; role: UserRole;
  department?: string | null; position?: string | null; departmentId?: string | null; positionId?: string | null; side?: UserSide;
  /** Extra roles (migration 0349): other desk positions the person holds besides their main one. */
  extraRoles?: { positionId: string; departmentId: string }[];
  managerId: string | null;
  isActive: boolean; mustChangePassword: boolean; isLocked?: boolean; twoStep?: boolean; lastLoginAt: string | null;
  /** When the newest invitation email went out (audit_log user.invite / user.resend_invite). */
  lastInvitedAt?: string | null;
}
interface Payload { data: Row[]; generatedAt: string; rolesField?: boolean }

const departmentNote = (d: Department | undefined): string | null => (d ? KIND_NOTE[d.kind] ?? null : null);

type CompanyFilter = 'all' | Company;
const companyText = (companies: readonly Company[]): string => (companies.length === 0 ? 'Owner portal' : companies.map(sideLabel).join(', '));
const roleName = (u: Pick<Row, 'role' | 'position'>): string => (u.role === 'owner' ? 'Owner' : u.position?.trim() || 'No position');

/** "Position · Department", skipping what is not set. */
const jobLine = (u: Pick<Row, 'department' | 'position'>) => [u.position, u.department].map(v => (v ?? '').trim()).filter(Boolean).join(' · ');
/** The side of one place: the department's, or the person's own in a department on both sides. */
const placeSide = (u: Pick<Row, 'side'>, d: Department | undefined): UserSide => (d && d.side !== 'both' ? d.side : u.side ?? 'both');
const roleText = (roles: readonly RoleLabel[], sep: string): string => roles.map(r => [r.position, r.department].filter(Boolean).join(' · ')).join(sep);

const FALLBACK: Payload = {
  generatedAt: '',
  data: [
    { id: 'u1', fullName: 'Lee Wei Siang', email: 'management@theconts.com', phone: '+60 12-345 6702', role: 'management', department: 'Management', position: 'Director', managerId: null, isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-16' },
    { id: 'u2', fullName: 'Aina Zulkifli', email: 'aina@theconts.com', phone: '+60 12-345 6701', role: 'operations_staff', side: 'conts', department: 'Operations', position: 'Operations Manager', managerId: 'u1', isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-16' },
    { id: 'u4', fullName: 'Priya Devi', email: 'finance@theconts.com', phone: '+60 12-345 6703', role: 'operations_staff', department: 'Finance', position: 'Finance Admin', managerId: 'u1', isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-16' },
    { id: 'u3', fullName: 'Chan Wei Wen', email: 'weiwen@theconts.com', phone: '+60 12-345 6704', role: 'operations_staff', side: 'dream_crafter', department: 'Admin', position: 'Admin', managerId: 'u2', isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-15' },
    { id: 'u5', fullName: 'Nurul Huda', email: 'nurul@theconts.com', phone: '+60 12-345 6705', role: 'housekeeper', side: 'conts', department: 'Cleaning', position: 'Cleaner', managerId: 'u2', isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-16' },
    { id: 'u6', fullName: 'Faridah Ismail', email: 'faridah@theconts.com', phone: '+60 12-345 6706', role: 'housekeeper', side: 'conts', department: 'Cleaning', position: 'Cleaner', managerId: 'u2', isActive: true, mustChangePassword: true, lastLoginAt: null },
    { id: 'u7', fullName: 'Hafiz Omar', email: 'hafiz@theconts.com', phone: '+60 12-345 6707', role: 'technician', side: 'conts', department: 'Maintenance', position: 'Technician', managerId: 'u2', isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-14' },
    { id: 'u8', fullName: 'Tan Boon Huat', email: 'tanbh@example.com', phone: '+60 12-345 6715', role: 'owner', managerId: null, isActive: true, mustChangePassword: false, lastLoginAt: '2026-09-12' },
  ],
};

/** An account that was invited and never signed in: the invitation can be sent again or cancelled. */
const neverSignedIn = (u: Row): boolean => u.mustChangePassword && !u.lastLoginAt;

/** Invited but never signed in is a distinct state from active — an account on
 *  a temporary password is a security item, not a neutral one. Owners are portal
 *  users, never part of the staff account states. */
function status(u: Row): { label: string; tone: Tone } {
  if (!u.isActive) return { label: 'Inactive', tone: 'neutral' };
  if (u.isLocked) return { label: 'Locked', tone: 'critical' };
  if (u.role === 'owner') return neverSignedIn(u) ? { label: 'Has not signed in yet', tone: 'warning' } : { label: 'Portal only', tone: 'neutral' };
  if (u.mustChangePassword && !u.lastLoginAt) return { label: 'Invited', tone: 'warning' };
  return { label: 'Active', tone: 'success' };
}

const isFieldLogin = (u: Pick<Row, 'role'>): boolean => isFieldRole(u.role);
// A locked invitee still counts: they need the invitation, and sending it again unlocks them. Owners are not staff invitees.
const isInvited = (u: Row) => u.isActive && neverSignedIn(u) && u.role !== 'owner' && !isFieldLogin(u);
/** "7 active, 7 invited, 2 switched off": the same states as the table's Status column, so the numbers add up. */
function accountsBreakdown(rows: Row[]) {
  const by = (label: string) => rows.filter(r => status(r).label === label).length;
  return ([['Active', 'active'], ['Invited', 'invited'], ['Locked', 'locked'], ['Inactive', 'switched off'], ['Portal only', 'owner logins'], ['Has not signed in yet', 'owner invitations not used']] as const)
    .map(([label, word]) => [by(label), word] as const).filter(([n]) => n > 0).map(([n, word]) => `${count(n)} ${word}`).join(', ');
}
const SIGNED_OUT_NOTE = 'They have been signed out on every device. When they sign in with this, they must choose their own password before they can do anything else.';
const FIRST_PIN_NOTE = 'Give this to them in person. On the field app they sign in with the employee ID and this PIN within 7 days, then choose their own PIN.';
const NO_MAIL_INVITE = 'To get them in now, use Reset password in their row menu and pass the temporary password on yourself.';

/** When the newest invitation went out, and a Resend button for management. */
const ACCOUNT_KEYS = new Set(['edit', 'invite', 'on']);
/** The email, or for a PIN-only login its employee ID. */
const contactOf = (u: Pick<Row, 'email' | 'employeeId'>): string => (hasRealEmail(u.email) ? u.email : u.employeeId ?? 'No email');

function InviteCell({ u, onResend }: { u: Row; onResend?: () => void }) {
  return (
    <span className="flex items-center gap-2 min-w-0 flex-wrap" onClick={e => e.stopPropagation()}>
      <span className="text-caption text-muted-ink whitespace-nowrap">{u.lastInvitedAt ? `Sent ${date(u.lastInvitedAt)}` : 'Date unknown'}</span>
      {onResend && (
        <button type="button" onClick={onResend} aria-label={`Resend invitation to ${personName(u.fullName)}`}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 max-md:min-h-11 rounded-control border-none bg-transparent text-caption font-semibold text-ink-2 cursor-pointer hover:bg-muted hover:text-ink [font-family:inherit]">
          <Icon name="Send" size="sm" />Resend
        </button>
      )}
    </span>
  );
}

/** "Reports to" choices: active staff only, with the email after any name that appears twice so
 *  two people both called "New Staff" can be told apart. `keep` stays listed even if switched off, so an
 *  existing manager still shows as selected instead of the form silently reading "No manager". */
function managerOptions(staff: Row[], exclude?: string, keep?: string | null) {
  const list = staff.filter(s => s.id !== exclude && (s.isActive || s.id === keep));
  const seen = new Map<string, number>();
  for (const s of list) seen.set(s.fullName, (seen.get(s.fullName) ?? 0) + 1);
  return list.map(s => ({
    value: s.id,
    label: `${personName(s.fullName)}${(seen.get(s.fullName) ?? 0) > 1 ? ` (${s.email})` : ''}${s.isActive ? '' : ' (switched off)'}`,
  }));
}


/* ------------------------------- styles ------------------------------- */
// Left accent on org cards — the -line tone shade, as a box-shadow inset (kept off
// the border so it does not change the card geometry). Static per-tone literals so
// the JIT scanner sees each class.
const ORG_ACCENT: Record<Tone, string> = {
  success:  '[box-shadow:inset_3px_0_0_var(--color-success-line)]',
  warning:  '[box-shadow:inset_3px_0_0_var(--color-warning-line)]',
  critical: '[box-shadow:inset_3px_0_0_var(--color-critical-line)]',
  info:     '[box-shadow:inset_3px_0_0_var(--color-info-line)]',
  neutral:  '[box-shadow:inset_3px_0_0_var(--color-neutral-line)]',
};

export default function UsersPage() {
  const { data, loading, error, reload } = useApi<Payload>('/users', FALLBACK);
  const toast = useToast();

  const [tab, setTab] = useState<'users' | 'permissions' | 'org' | 'signins'>('users');

  // Optimistic overlay: invited users prepend, per-id edits merge on top.
  const [added] = useState<Row[]>([]);
  const [edits, setEdits] = useState<Record<string, Partial<Row>>>({});
  const rows = useMemo(
    () => [...added, ...(data?.data ?? [])].map(r => ({ ...r, ...edits[r.id] })),
    [added, data, edits],
  );
  const nameById = useMemo(() => Object.fromEntries(rows.map(r => [r.id, personName(r.fullName)])), [rows]);

  const staff = rows.filter(r => r.role !== 'owner');
  // The managed departments and positions (Permissions > Departments and positions) feed the forms and the side label.
  const { user: me } = useSession();
  const canManage = me?.role === 'management';
  const { data: deptData, reload: reloadDepartments } = useDepartments(canManage);
  // The list can be edited on the Permissions tab, so it is read again when the user comes back to Users.
  useEffect(() => { if (tab === 'users' && canManage) reloadDepartments(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const departments = useMemo(() => deptData?.departments ?? [], [deptData]);
  const departmentById = useMemo(() => new Map(departments.map(d => [d.id, d])), [departments]);
  // A row from before the managed list has only the text, so it is matched by name.
  const departmentOfRow = useMemo(() => (u: Row) => (u.departmentId ? departmentById.get(u.departmentId) : undefined) ?? departments.find(x => x.name === u.department), [departmentById, departments]);
  const deskDepartments = useMemo(() => departments.filter(d => !isFieldKind(d.kind)), [departments]);
  const editDepartmentsOf = (u: Row): Department[] => {
    if (!isFieldLogin(u)) return deskDepartments;
    const ownDepartment = departmentOfRow(u);
    return ownDepartment ? [ownDepartment] : [];
  };
  const positionById = useMemo(() => new Map(departments.flatMap(d => d.positions.map(p => [p.id, { position: p, department: d }] as const))), [departments]);
  const extraPlacesOf = useMemo(() => (u: Row) => (u.extraRoles ?? []).flatMap(r => {
    const hit = positionById.get(r.positionId);
    return hit && hit.position.id !== u.positionId && hit.department.kind === 'staff' ? [hit] : [];
  }), [positionById]);
  /** The main role's side: what Works on edits. */
  const mainSideOf = useMemo(() => (u: Row): UserSide => placeSide(u, departmentOfRow(u)), [departmentOfRow]);
  /** Every role's side together: roles on both companies show both. */
  const sideValueOf = useMemo(() => (u: Row): UserSide => {
    const sides = new Set([mainSideOf(u), ...extraPlacesOf(u).map(x => placeSide(u, x.department))]);
    const [only] = sides;
    return sides.size === 1 && only ? only : 'both';
  }, [mainSideOf, extraPlacesOf]);
  const rolesOf = useMemo(() => (u: Row): RoleLabel[] => (u.role === 'owner'
    ? [{ position: 'Owner', department: null }]
    : [{ position: roleName(u), department: u.department ?? null }, ...extraPlacesOf(u).map(x => ({ position: x.position.name, department: x.department.name }))]), [extraPlacesOf]);
  const roleFilterOptions = useMemo(() => [
    { value: 'owner', label: 'Owner' },
    { value: 'none', label: 'No position' },
    ...departments.flatMap(d => d.positions.map(p => ({ value: p.id, label: p.name, group: d.name }))),
  ], [departments]);
  const companiesOfRow = useMemo(() => (u: Row): readonly Company[] => (u.role === 'owner' ? [] : companiesOf(sideValueOf(u))), [sideValueOf]);
  const [companyFilter, setCompanyFilter] = useState<CompanyFilter>('all');
  const shownRows = companyFilter === 'all' ? rows : rows.filter(u => companiesOfRow(u).includes(companyFilter));
  const companyFilterOptions = [
    { key: 'all' as const, label: 'All', count: rows.length },
    ...COMPANIES.map(company => ({ key: company, label: sideLabel(company), count: rows.filter(u => companiesOfRow(u).includes(company)).length })),
  ];

  const columns = useMemo<Column<Row>[]>(() => [
    // Name and email in one cell; the phone and the full details are in the quick view a row click opens.
    { key: 'name', label: 'User', value: u => personName(u.fullName), text: u => `${personName(u.fullName)} ${contactOf(u)}`, hideable: false, width: 220,
      render: u => (
        <span className="flex items-center gap-2.5 min-w-0">
          <span className={cx('w-[30px] h-[30px] flex-none rounded-full grid place-items-center text-caption font-semibold', 'bg-muted text-muted-ink')}>
            {initials(u.fullName)}
          </span>
          <span className="flex flex-col gap-px min-w-0">
            <span className="text-copy font-medium whitespace-nowrap overflow-hidden text-ellipsis" title={personName(u.fullName)}>{personName(u.fullName)}</span>
            <span className="text-caption text-muted-ink whitespace-nowrap overflow-hidden text-ellipsis" title={contactOf(u)}>{contactOf(u)}</span>
          </span>
        </span>
      ) },
    { key: 'company', label: 'Company', value: u => companyText(companiesOfRow(u)), width: 180,
      render: u => (u.role === 'owner' ? <span className="text-copy text-muted-ink">Owner portal</span> : <CompanyBadges side={sideValueOf(u)} />) },
    // Filtering by a role finds everyone who holds it, as their main role or an extra one.
    { key: 'role', label: 'Position & dept.', value: u => roleName(u), text: u => roleText(rolesOf(u), ', '), width: 220,
      filter: { kind: 'select', multi: true, display: 'menu', options: roleFilterOptions },
      filterMatch: (u, picked) => (u.role === 'owner' ? picked.has('owner')
        : (!u.positionId && picked.has('none')) || [u.positionId, ...extraPlacesOf(u).map(x => x.position.id)].some(id => !!id && picked.has(id))),
      render: u => (
        <RoleBadges roles={rolesOf(u)} />
      ) },
    { key: 'department', label: 'Department', value: u => u.department || null, hidden: true, width: 160 },
    { key: 'email', label: 'Email or employee ID', value: contactOf, hidden: true, width: 210 },
    { key: 'phone', label: 'Phone', type: 'phone', value: u => u.phone || null, hidden: true, width: 140 },
    { key: 'manager', label: 'Reports to', type: 'person', value: u => (u.managerId ? nameById[u.managerId] ?? null : null), width: 140 },
    { key: 'lastLogin', label: 'Last sign-in', type: 'date', value: u => u.lastLoginAt, hidden: true, width: 130 },
    // Status over its date: the last sign-in, or for an invited person when the invitation went out, with a small Resend.
    { key: 'status', label: 'Status', type: 'status', value: u => status(u).label, status: u => status(u), width: 150,
      render: u => (
        <span className="flex flex-col items-start gap-1 min-w-0">
          <StatusBadge tone={status(u).tone} label={status(u).label} size="sm" strong />
          {isInvited(u)
            ? <InviteCell u={u} onResend={canManageRef.current ? () => resendRef.current(u) : undefined} />
            : <span className="text-caption text-muted-ink whitespace-nowrap">{u.lastLoginAt ? `Signed in ${date(u.lastLoginAt)}` : 'Never signed in'}</span>}
        </span>
      ) },
    { key: 'invited', label: 'Invitation sent', type: 'date', value: u => (isInvited(u) ? u.lastInvitedAt ?? null : null), hidden: true, width: 140 },
    // The menu is read through a ref: its actions depend on state the memoised columns would otherwise hold stale.
    { key: 'actions', label: '', width: 40, align: 'right', noExport: true, sortable: false, filter: false, hideable: false,
      render: u => <RowActions name={personName(u.fullName)} items={actionsRef.current(u)} /> },
  ], [nameById, companiesOfRow, sideValueOf, rolesOf, roleFilterOptions, extraPlacesOf]);
  const invitedRows = rows.filter(isInvited);
  const invitedCount = invitedRows.length;
  const actionsRef = useRef<(u: Row) => RowAction[]>(() => []);
  const resendRef = useRef<(u: Row) => void>(() => {});
  const canManageRef = useRef(false);

  /* ------------------------------ invite ------------------------------ */
  const [inviteOpen, setInviteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [managerId, setManagerId] = useState<string>('');
  const [departmentId, setDepartmentId] = useState('');
  const [positionId, setPositionId] = useState('');
  const [side, setSide] = useState<UserSide>('conts');
  const [invitePhone, setInvitePhone] = useState('');
  const inviteIsField = !!departmentId && isFieldKind(departmentById.get(departmentId)?.kind ?? 'staff');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [lastTempPassword, setLastTempPassword] = useState<{ name: string; password: string } | null>(null);

  function resetInvite() {
    setInviteOpen(false); setFullName(''); setEmail(''); setInvitePhone('');
    setManagerId(''); setDepartmentId(''); setPositionId(''); setSide('conts'); setFieldErrors({}); setBusy(false);
  }

  async function submitInvite(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const errs: Record<string, string> = {};
    if (!fullName.trim()) errs.fullName = 'Enter a full name.';
    if (inviteIsField) {
      const phoneErr = phoneProblem(invitePhone);
      if (phoneErr) errs.phone = phoneErr;
    } else {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errs.email = 'Enter a valid work email.';
      if (rows.some(r => r.email.toLowerCase() === email.trim().toLowerCase())) errs.email = 'That email already has an account.';
    }
    if (!departmentId) errs.departmentId = 'Pick a department.';
    const positionProblem = positionProblemOf(departmentById.get(departmentId), positionId);
    if (positionProblem) errs.positionId = positionProblem;
    if (Object.keys(errs).length) { setFieldErrors(errs); return; }

    setBusy(true); setFieldErrors({});
    if (inviteIsField) {
      await submitFieldPerson();
      return;
    }
    try {
      const res = await api.post<{ id: string; delivery: string; reason?: string }>('/users', {
        fullName: fullName.trim(), email: email.trim(), side, departmentId, positionId: positionId || null, managerId: managerId || null,
      });
      toast(res.delivery === 'sent'
        ? { tone: 'success', title: `Invitation sent to ${fullName.trim()}.`, body: 'A temporary password was emailed. They must change it on first sign-in.' }
        : { tone: 'warning', title: `${fullName.trim()}'s account was created, but the email was not delivered.`, body: res.reason ?? 'The email service is not connected, so the invitation is waiting to be sent. Ask them to use Forgot password once email works.' });
      reload();
      resetInvite();
    } catch (err) {
      if (err instanceof ApiFailure && err.fields) setFieldErrors(err.fields);
      toast({ tone: 'critical', title: 'The invitation was not sent.', body: errorMessage(err, 'Try again in a moment.') });
      setBusy(false);
    }
  }

  async function submitFieldPerson() {
    const name = fullName.trim();
    try {
      const addedLogin = await api.post<{ userId: string; employeeId: string; pin: string }>('/users', {
        fullName: name, phone: invitePhone.trim() || null, departmentId, positionId, managerId: managerId || null,
      });
      toast({ tone: 'success', title: `${name} added.`, body: 'They are on HR > Employees too. Pass on the employee ID and PIN below.' });
      setTempShown({ name, email: addedLogin.employeeId, password: addedLogin.pin, note: FIRST_PIN_NOTE });
      reload();
      resetInvite();
    } catch (err) {
      if (err instanceof ApiFailure && err.fields) setFieldErrors(err.fields);
      toast({ tone: 'critical', title: `${name} was not added.`, body: errorMessage(err, 'Try again in a moment.') });
      setBusy(false);
    }
  }

  /* ----------------------------- edit user ---------------------------- */
  const [editing, setEditing] = useState<Row | null>(null);
  const [editManager, setEditManager] = useState<string>('');
  const [editActive, setEditActive] = useState(true);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editDepartmentId, setEditDepartmentId] = useState('');
  const [editPositionId, setEditPositionId] = useState('');
  const [editSide, setEditSide] = useState<UserSide>('both');
  const [editExtras, setEditExtras] = useState<string[]>([]);
  const [editErrors, setEditErrors] = useState<{ fullName?: string; email?: string; phone?: string; side?: string; departmentId?: string; positionId?: string; extraPositionIds?: string }>({});

  function openEdit(u: Row) {
    const d = departmentOfRow(u);
    const p = d?.positions.find(x => x.id === u.positionId) ?? d?.positions.find(x => x.name === u.position);
    setEditing(u); setEditManager(u.managerId ?? ''); setEditActive(u.isActive);
    setEditName(u.fullName); setEditEmail(u.email); setEditPhone(u.phone ?? ''); setEditDepartmentId(d?.id ?? ''); setEditPositionId(p?.id ?? ''); setEditSide(mainSideOf(u)); setEditExtras(extraPlacesOf(u).map(x => x.position.id)); setEditErrors({});
  }
  // Re-send the invitation to someone who was invited but never signed in — a fresh
  // temporary password, emailed immediately. See functions/api/users/[id]/resend-invite.ts.
  async function resendInvite(u: Row) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.post<{ delivery: string; reason?: string }>(`/users/${u.id}/resend-invite`, {});
      toast(deliveryToast(res, { title: `Invitation re-sent to ${u.email}.`, body: 'A fresh temporary password is on its way.' }, 'invitation', NO_MAIL_INVITE));
      setEditing(null); setConfirm(null);
      reload();
    } catch (err) {
      toast({ tone: 'critical', title: 'Could not re-send the invitation.', body: errorMessage(err, 'Try again in a moment.') });
    } finally {
      setBusy(false);
    }
  }
  // A one-time reset link shown here once, for management to pass on by WhatsApp or in person when the
  // reset email cannot reach the person. See functions/api/users/[id]/reset-link.ts.
  const [resetLink, setResetLink] = useState<{ link: string; expiresAt: string; email: string } | null>(null);
  async function makeResetLink(u: Row) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.post<{ link: string; expiresAt: string; email: string }>(`/users/${u.id}/reset-link`, {});
      setResetLink(res);
    } catch (err) {
      toast({ tone: 'critical', title: 'Could not make a reset link.', body: errorMessage(err, 'Try again in a moment.') });
    } finally {
      setBusy(false);
    }
  }
  /* ---------------------------- row actions --------------------------- */
  // Passwords stay hashed. The one exception is Reset password: the server returns a temporary password
  // once, it is shown here once to be passed on, and it is dropped from memory when this box closes.
  // See functions/api/users/[id]/security.ts.
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [tempShown, setTempShown] = useState<{ name: string; email: string; password: string; note: string } | null>(null);

  function confirmResend(u: Row) {
    setConfirm({
      title: `Resend the invitation to ${personName(u.fullName)}?`,
      body: 'They get a fresh temporary password by email. The one in the earlier email stops working.',
      meta: `Sent to ${u.email}${u.lastInvitedAt ? ` · last sent ${date(u.lastInvitedAt)}` : ''}`, confirmLabel: 'Resend invitation', busyLabel: 'Sending…',
      onConfirm: () => resendInvite(u),
    });
  }
  resendRef.current = confirmResend;
  canManageRef.current = canManage;
  // One request per person, one after another, so each gets their own password and audit row; a refusal for one
  // (they signed in meanwhile) does not stop the rest.
  async function resendAll() {
    const list = invitedRows;
    let sent = 0, noMail = 0, other = 0;
    const refused: string[] = [];
    setBusy(true);
    for (const u of list) {
      try {
        const res = await api.post<{ delivery: string; reason?: string }>(`/users/${u.id}/resend-invite`, {});
        if (res.delivery === 'sent') sent++;
        else if (res.delivery === 'failed' && /not configured/i.test(res.reason ?? '')) noMail++;
        else other++;
      } catch { refused.push(personName(u.fullName)); }
    }
    setBusy(false);
    setConfirm(null);
    reload();
    const tail = refused.length ? ` Not re-sent: ${refused.join(', ')}.` : '';
    if (noMail) toast({ tone: 'critical', title: 'Invitations were not emailed: email is not set up on this system.',
      body: `New temporary passwords were made for ${plural(list.length - refused.length, 'person', 'people')}, but no mail provider key is set here, so nothing went out. ${NO_MAIL_INVITE}${tail}` });
    else if (other || refused.length) toast({ tone: 'warning', title: `${sent} of ${list.length} invitations sent.`,
      body: `${other ? `${other} still waiting or failed, and will be sent again.` : ''}${tail}`.trim() });
    else toast({ tone: 'success', title: `${plural(sent, 'invitation')} re-sent.`, body: 'Each person has a fresh temporary password by email.' });
  }

  async function act(u: Row, call: () => Promise<unknown>, done: string, body?: string) {
    setBusy(true);
    try {
      const res = (await call()) as { delivery?: string; reason?: string } | undefined;
      if (res?.delivery && res.delivery !== 'sent') {
        toast(res.delivery === 'failed'
          ? { tone: 'critical', title: 'The email could not be sent.', body: res.reason ?? 'Email sending is not set up on this system.' }
          : { tone: 'warning', title: 'The email is waiting to be sent.', body: res.reason ?? 'It will send shortly.' });
      } else toast({ tone: 'success', title: done, body });
      reload();
      setConfirm(null);
    } catch (err) {
      toast({ tone: 'critical', title: `Nothing changed for ${personName(u.fullName)}.`, body: errorMessage(err, 'Try again in a moment.') });
    } finally {
      setBusy(false);
    }
  }
  /* ---------------------------- quick view ---------------------------- */
  const [viewingId, setViewingId] = useState<string | null>(null);
  const viewing = viewingId ? rows.find(r => r.id === viewingId) ?? null : null;
  async function copyEmail(email: string) {
    try { await navigator.clipboard.writeText(email); toast({ tone: 'success', title: 'Email copied.' }); }
    catch { toast({ tone: 'warning', title: 'Copy did not work.', body: 'Select the email and copy it by hand.' }); }
  }

  async function copyResetLink() {
    if (!resetLink) return;
    try { await navigator.clipboard.writeText(resetLink.link); toast({ tone: 'success', title: 'Reset link copied.', body: 'Send it to the person directly. It works once and expires in 60 minutes.' }); }
    catch { toast({ tone: 'warning', title: 'Copy did not work.', body: 'Select the link and copy it by hand.' }); }
  }
  const security = (u: Row, action: string) => () => api.post(`/users/${u.id}/security`, { action });
  const setActive = (u: Row, isActive: boolean) => async () => {
    await api.patch(`/users/${u.id}`, { isActive });
    setEdits(m => ({ ...m, [u.id]: { ...m[u.id], isActive } }));
  };

  actionsRef.current = u => actionsFor(u);
  function actionsFor(u: Row): RowAction[] {
    const self = u.id === me?.id;
    const invited = neverSignedIn(u);
    // Only management may change an account (functions/api/users/[id].ts); others read the list.
    if (!canManage) return [];
    const items: RowAction[] = [{ key: 'edit', label: 'Edit user info', icon: 'Pencil', run: () => openEdit(u) }];
    const field = isFieldLogin(u);
    if (u.isActive && invited && !field) items.push({ key: 'invite', label: 'Resend invitation', icon: 'Send', run: () => confirmResend(u) });
    if (u.isActive && !invited && !field) items.push({ key: 'reset', label: 'Email a password reset link', icon: 'Mail', run: () => setConfirm({
      title: `Send ${personName(u.fullName)} a password reset link?`,
      body: 'They get an email with a link to choose a new password. It works once and expires in 60 minutes. Their current password keeps working until they use it.',
      meta: `Sent to ${u.email}`, confirmLabel: 'Send link', busyLabel: 'Sending…',
      onConfirm: () => act(u, security(u, 'reset_email'), `Reset link sent to ${u.email}.`),
    }) });
    // Never for another management account (owner, 24 Nov 2026; reset-link.ts refuses it too).
    if (u.isActive && !invited && !field && u.role !== 'management') items.push({ key: 'link', label: 'Get a reset link to pass on', icon: 'Link', run: () => makeResetLink(u) });
    // Nor a temporary password (users/[id]/security.ts refuses it): they use the emailed link.
    if (u.isActive && !self && u.role !== 'management') items.push({ key: 'temp', label: field ? 'Reset PIN' : 'Reset password', icon: 'KeyRound', run: () => setConfirm({
      title: `Reset ${personName(u.fullName)}'s ${field ? 'PIN' : 'password'}?`,
      body: 'Their current password stops working and they are signed out on every device now, connected AI apps included. You get a temporary password to give them, which works for 7 days; when they sign in with it, they must choose their own before they can do anything else.',
      confirmLabel: 'Reset and sign out', busyLabel: 'Resetting…', danger: true,
      onConfirm: () => act(u, async () => {
        const res = await api.post<{ tempPassword: string }>(`/users/${u.id}/security`, { action: 'temp_password' });
        setTempShown({ name: personName(u.fullName), email: hasRealEmail(u.email) ? u.email : u.employeeId ?? u.email, password: res.tempPassword, note: SIGNED_OUT_NOTE });
      }, `${personName(u.fullName)}'s password was reset.`, 'They have been signed out on every device.'),
    }) });
    if (!self) items.push({ key: 'revoke', label: 'Sign out everywhere', icon: 'LogOut', run: () => setConfirm({
      title: `Sign ${personName(u.fullName)} out everywhere?`,
      body: 'Ends their sessions on every phone and computer straight away, and disconnects their AI apps. Their password does not change, so they can sign in again. Use this for a lost phone or a shared computer.',
      confirmLabel: 'Sign out everywhere', busyLabel: 'Signing out…', danger: true,
      onConfirm: () => act(u, security(u, 'revoke_sessions'), `${personName(u.fullName)} has been signed out on every device.`),
    }) });
    if (u.twoStep && !self) items.push({ key: '2fa', label: 'Reset two-step sign-in', icon: 'ShieldOff', run: () => setConfirm({
      title: `Reset ${personName(u.fullName)}'s two-step sign-in?`,
      body: 'Use this when they lost their phone. Their authenticator code and backup codes stop working, and they sign in with their password alone. If their department requires two-step sign-in, they are asked to set it up again straight after signing in.',
      confirmLabel: 'Reset two-step sign-in', busyLabel: 'Resetting…', danger: true,
      onConfirm: () => act(u, security(u, 'reset_2fa'), `${personName(u.fullName)}'s two-step sign-in was reset.`),
    }) });
    if (u.isActive && u.isLocked) items.push({ key: 'unlock', label: 'Unlock account', icon: 'LockOpen', run: () => setConfirm({
      title: `Unlock ${personName(u.fullName)}'s account?`,
      body: 'Too many wrong passwords locked this account for a while. Unlocking lets them try again now instead of waiting.',
      confirmLabel: 'Unlock', busyLabel: 'Unlocking…',
      onConfirm: () => act(u, security(u, 'unlock'), `${personName(u.fullName)}'s account is unlocked.`),
    }) });
    if (u.isActive && !self) items.push({ key: 'off', label: 'Switch off account', icon: 'UserX', danger: true, run: () => setConfirm({
      title: `Switch off ${personName(u.fullName)}'s account?`,
      body: 'They are signed out at once and cannot sign in. Nothing is deleted: their password, history and records stay, and you can switch the account back on at any time.',
      confirmLabel: 'Switch off', busyLabel: 'Switching off…', danger: true,
      onConfirm: () => act(u, setActive(u, false), `${personName(u.fullName)}'s account is switched off.`),
    }) });
    if (!u.isActive) items.push({ key: 'on', label: 'Switch account back on', icon: 'UserCheck', run: () => setConfirm({
      title: `Switch ${personName(u.fullName)}'s account back on?`,
      body: 'They can sign in again with their existing password.',
      confirmLabel: 'Switch on', busyLabel: 'Saving…',
      onConfirm: () => act(u, setActive(u, true), `${personName(u.fullName)}'s account is switched back on.`),
    }) });
    if (!self && neverSignedIn(u) && !field) items.push({ key: 'cancel', label: 'Cancel invitation', icon: 'Trash2', danger: true, run: () => setConfirm({
      title: `Cancel ${personName(u.fullName)}'s invitation?`,
      body: 'The account is removed and the email is free to invite again. Use this when the wrong person or the wrong address was invited.',
      meta: u.email, confirmLabel: 'Cancel invitation', busyLabel: 'Removing…', danger: true,
      onConfirm: () => act(u, () => api.del(`/users/${u.id}`), `${personName(u.fullName)}'s invitation is cancelled.`),
    }) });
    // Grouped like the menu reads: account first, then sign-in security, then what locks the person out.
    const groupOf = (a: RowAction): string => (a.key === 'off' || a.key === 'cancel' ? 'Danger zone' : ACCOUNT_KEYS.has(a.key) ? 'Account' : 'Security');
    const order = ['Account', 'Security', 'Danger zone'];
    return items.map(a => ({ ...a, group: groupOf(a) })).sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  }

  const editPlaceChanged = !!editing && (editDepartmentId !== (departmentOfRow(editing)?.id ?? '') || editPositionId !== (editing.positionId ?? '') || editSide !== mainSideOf(editing));
  // Extra roles are for desk staff only; a person moved into Management drops them on save.
  const editTakesExtras = !!data?.rolesField && !!editing && editing.role !== 'owner' && departmentById.get(editDepartmentId)?.kind === 'staff';
  const editExtrasChanged = !!editing && [...editExtras].sort().join() !== extraPlacesOf(editing).map(x => x.position.id).sort().join();
  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing || busy) return;
    const errs: { fullName?: string; email?: string; phone?: string; positionId?: string } = {};
    if (!editName.trim()) errs.fullName = 'Enter a name.';
    const editingField = isFieldLogin(editing);
    if (!editingField && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(editEmail)) errs.email = 'Enter a valid email address.';
    const isOwner = editing.role === 'owner';
    const phoneErr = isOwner || editingField ? phoneProblem(editPhone) : null;
    if (phoneErr) errs.phone = phoneErr;
    const positionProblem = isOwner ? null : positionProblemOf(departmentById.get(editDepartmentId), editPositionId);
    if (positionProblem) errs.positionId = positionProblem;
    // An owner has no department; a staff account must keep one.
    const noDepartment = !isOwner && !editDepartmentId;
    if (Object.keys(errs).length || noDepartment) { setEditErrors({ ...errs, ...(noDepartment ? { departmentId: 'Pick a department.' } : {}) }); return; }

    setBusy(true); setEditErrors({});
    const editedDept = departmentById.get(editDepartmentId);
    const editedPosition = editedDept?.positions.find(p => p.id === editPositionId);
    const placeChanged = !isOwner && (editDepartmentId !== (departmentOfRow(editing)?.id ?? '') || editPositionId !== (editing.positionId ?? '') || editSide !== mainSideOf(editing)) || editExtrasChanged;
    const extraPositionIds = editTakesExtras ? editExtras.filter(id => id !== editPositionId) : [];
    const patch = editingField
      ? { managerId: editManager || null, isActive: editActive, fullName: editName.trim(), phone: editPhone.trim() || null, positionId: editPositionId || null }
      : {
        managerId: editManager || null, isActive: editActive,
        fullName: editName.trim(), ...(isOwner ? {} : { email: editEmail.trim().toLowerCase() }),
        ...(isOwner ? { phone: editPhone.trim() || null } : { side: editSide, departmentId: editDepartmentId, positionId: editPositionId || null }),
        ...(!isOwner && data?.rolesField ? { extraPositionIds } : {}),
      };
    try {
      await api.patch(`/users/${editing.id}`, patch);
      setEdits(m => ({ ...m, [editing.id]: {
        ...m[editing.id], managerId: patch.managerId, isActive: patch.isActive, fullName: patch.fullName,
        ...(editingField || isOwner ? {} : { email: editEmail.trim().toLowerCase() }),
        ...(isOwner || editingField ? { phone: editPhone.trim() || null } : {}),
        ...(isOwner ? {} : { side: editSide, departmentId: editDepartmentId, positionId: editPositionId || null, department: editedDept?.name ?? null, position: editedPosition?.name ?? null }),
        ...(!isOwner && data?.rolesField ? { extraRoles: extraPositionIds.flatMap(id => { const hit = positionById.get(id); return hit ? [{ positionId: id, departmentId: hit.department.id }] : []; }) } : {}),
      } }));
      toast({
        tone: 'success',
        title: `${editName.trim()} updated.`,
        body: placeChanged
          ? 'Roles changed. Their access follows them straight away, on their next click.'
          : 'Account details saved.',
      });
      reload();
      setEditing(null);
    } catch (err) {
      if (err instanceof ApiFailure && err.fields) setEditErrors(err.fields);
      toast({ tone: 'critical', title: `${personName(editing.fullName)} was not updated.`, body: errorMessage(err, 'Try again in a moment.') });
    }
    setBusy(false);
  }

  /* -------------------------- edit org chart -------------------------- */
  const [orgOpen, setOrgOpen] = useState(false);
  const [orgDraft, setOrgDraft] = useState<Record<string, string>>({});
  function openOrg() {
    setOrgDraft(Object.fromEntries(staff.map(s => [s.id, s.managerId ?? ''])));
    setOrgOpen(true);
  }
  async function submitOrg(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const patch: Record<string, Partial<Row>> = {};
    for (const s of staff) {
      const next = orgDraft[s.id] ?? '';
      if ((s.managerId ?? '') !== next) patch[s.id] = { managerId: next || null };
    }
    const changed = Object.keys(patch).length;
    try {
      if (changed) await api.put('/users/org-chart', { managers: staff.map(s => ({ id: s.id, managerId: orgDraft[s.id] || null })) });
      setEdits(m => {
        const merged = { ...m };
        for (const [id, p] of Object.entries(patch)) merged[id] = { ...merged[id], ...p };
        return merged;
      });
      toast({
        tone: 'success',
        title: changed ? 'Reporting line updated.' : 'No changes to the reporting line.',
        body: changed ? 'This changes escalation and rosters. It does not change anyone’s permissions.' : undefined,
      });
      if (changed) reload();
      setOrgOpen(false);
    } catch (err) {
      toast({ tone: 'critical', title: 'Reporting line was not saved.', body: errorMessage(err, 'Try again in a moment.') });
    }
    setBusy(false);
  }

  /* ------------------------------- tabs ------------------------------- */
  const tabs: { key: typeof tab; label: string }[] = [
    { key: 'users', label: 'Users' },
    { key: 'permissions', label: 'Permissions' },
    { key: 'org', label: 'Organisation chart' },
    ...(canManage ? [{ key: 'signins' as const, label: 'Sign-ins' }] : []),
  ];

  return (
    <>
      <PageHeader
        title="Users and roles"
        sub={data ? `${plural(rows.length, 'account')} · ${count(invitedCount)} invited and not yet signed in` : 'Loading accounts…'}
        primary={tab === 'users' && canManage && (
          <span className="flex gap-2 flex-wrap">
            {invitedCount > 0 && (
              <Button variant="secondary" size="sm" icon={<Icon name="Send" size="sm" />} onClick={() => setConfirm({
                title: `Resend the invitation to all ${plural(invitedCount, 'invited person', 'invited people')}?`,
                body: 'Everyone who was invited and has not signed in yet gets a fresh temporary password by email. The passwords in their earlier emails stop working.',
                meta: invitedRows.map(u => personName(u.fullName)).join(', '), confirmLabel: `Resend ${plural(invitedCount, 'invitation')}`, busyLabel: 'Sending…',
                onConfirm: resendAll,
              })}>Resend to all invited ({count(invitedCount)})</Button>
            )}
            <Button variant="primary" size="sm" onClick={() => { setLastTempPassword(null); setInviteOpen(true); }}>
              Invite user
            </Button>
          </span>
        )}
      />

      <SystemStats loading={loading && rows.length === 0} stats={[
        { label: 'Accounts', value: data ? count(rows.length) : undefined, hint: accountsBreakdown(rows) },
        { label: 'Invited', value: data ? count(invitedCount) : undefined, hint: 'Not signed in yet', warn: invitedCount > 0 },
        { label: 'Two-step on', value: data ? count(rows.filter(r => r.twoStep).length) : undefined, hint: 'Sign-in with a code' },
        { label: 'Locked', value: data ? count(rows.filter(r => r.isLocked).length) : undefined, hint: 'Too many wrong passwords', warn: rows.some(r => r.isLocked) },
      ]} />

      <div role="tablist" aria-label="Users and roles sections" className="flex shrink-0 gap-1 [border-bottom:1px_solid_var(--color-line)] overflow-x-auto mt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(t => {
          const on = tab === t.key;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.key)}
              className={cx(
                'px-1.5 py-3 mr-4 bg-transparent border-none cursor-pointer font-sans text-copy whitespace-nowrap',
                on ? 'font-semibold text-ink [box-shadow:inset_0_-2px_0_var(--color-gold)]' : 'font-normal text-muted-ink',
              )}
            >{t.label}</button>
          );
        })}
      </div>

      {error && tab !== 'users' && <StaleBanner message={`Showing the last list we have. ${error}`} onRetry={reload} />}

      {/* ------------------------------ Users tab ------------------------------ */}
      {/* This table only: a darker header band with a firm bottom edge, and a hover on every row so a wide row reads across. */}
      {tab === 'users' && (
        <div className="[&_thead_th]:!bg-[color-mix(in_srgb,var(--color-ink)_8%,var(--color-card))] [&_thead_th]:![box-shadow:inset_0_-2px_0_var(--color-ink-2)] [&_thead_th]:!text-ink-2 [&_tbody_tr:hover]:bg-gold-tint">
        <DataTable<Row>
          id="users" columns={columns} rows={data ? shownRows : null} rowKey={u => u.id}
          toolbar={<Segmented label="Company" options={companyFilterOptions} value={companyFilter} onChange={setCompanyFilter} />}
          filtered={companyFilter !== 'all'} onClearFilters={() => setCompanyFilter('all')}
          loading={loading} error={error} onRetry={reload} onRowClick={u => setViewingId(u.id)}
          pageSize={0} noun={['account', 'accounts']} exportName="users" defaultSort="name:asc"
          header={
            <div className="py-3 px-[22px] max-md:px-4 [border-bottom:1px_solid_var(--color-line)] text-meta text-muted-ink">
              Department and position set what a person can do. The reporting line is separate: see the organisation chart.
            </div>
          }
          empty={{ title: 'No accounts yet.', icon: 'Users' }}
          renderCard={u => {
            const s = status(u);
            return (
              <span className="flex items-center gap-3 min-w-0">
                <span className={cx('w-[32px] h-[32px] flex-none rounded-full grid place-items-center text-caption font-semibold', 'bg-muted text-muted-ink')}>
                  {initials(u.fullName)}
                </span>
                <span className="flex flex-col gap-1 min-w-0 flex-1">
                  <span className="text-copy font-medium truncate" title={personName(u.fullName)}>{personName(u.fullName)}</span>
                  <span className="flex items-baseline gap-1 min-w-0 text-meta" title={roleText(rolesOf(u), '\n')}>
                    <span className="text-ink truncate">{jobLine(u) || roleName(u)}</span>
                    {extraPlacesOf(u).length > 0 && <span className="flex-none text-muted-ink">+{plural(extraPlacesOf(u).length, 'role')}</span>}
                  </span>
                  <span className="text-meta text-muted-ink truncate" title={u.email}>{hasRealEmail(u.email) ? u.email : u.employeeId ?? 'No email'}</span>
                  <span className="flex items-center gap-1.5 flex-wrap">{u.role !== 'owner' && <CompanyBadges side={sideValueOf(u)} />}<StatusBadge tone={s.tone} label={s.label} size="sm" strong /></span>
                  {isInvited(u) && <InviteCell u={u} onResend={canManage ? () => confirmResend(u) : undefined} />}
                </span>
                <RowActions name={personName(u.fullName)} items={actionsFor(u)} />
              </span>
            );
          }}
        />
        </div>
      )}

      {/* ----------------------------- Sign-ins tab ----------------------------- */}
      {tab === 'signins' && canManage && <UsersSignIns people={rows.map(r => ({ id: r.id, fullName: personName(r.fullName) }))} />}

      {/* --------------------------- Permissions tab --------------------------- */}
      {tab === 'permissions' && <PermissionsChart />}

      {/* --------------------------- Organisation tab -------------------------- */}
      {tab === 'org' && (
        <Card>
          <div className="p-5 flex flex-col gap-5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-meta text-muted-ink max-w-[640px] leading-[1.5]">
                Reporting line, not a permission source. It drives escalation and rosters. Permissions come from the department and position on each account: see the Permissions tab.
              </span>
              <Button variant="secondary" size="sm" onClick={openOrg}>Edit structure</Button>
            </div>
            <OrgChart staff={staff.filter(s => s.isActive)} nameById={nameById} />
          </div>
        </Card>
      )}

      {/* ------------------------------ Invite modal ------------------------------ */}
      {inviteOpen && (
        <Modal
          title={inviteIsField ? 'Add a cleaner or technician' : 'Invite a new user'}
          sub={inviteIsField
            ? 'They sign in to the field app with an employee ID and a PIN, shown once after you add them.'
            : 'They are emailed a temporary password and must set their own on first sign-in.'}
          onClose={resetInvite}
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={resetInvite} disabled={busy}>Cancel</Button>
              <Button variant="primary" size="sm" type="submit" form="invite-form" loading={busy}>{inviteIsField ? 'Add and get PIN' : 'Send invitation'}</Button>
            </>
          }
        >
          <form id="invite-form" onSubmit={submitInvite} className="flex flex-col gap-4">
            <Field label="Full name" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Jane Tan" error={fieldErrors.fullName} />
            {inviteIsField
              ? <PhoneInput label="Phone" value={invitePhone} onChange={setInvitePhone} error={fieldErrors.phone} />
              : <Field label="Work email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="jane@theconts.com" error={fieldErrors.email} />}
            <PlaceFields departments={departments} side={side} onSide={setSide} departmentId={departmentId} positionId={positionId}
              onDepartment={v => { setDepartmentId(v); setPositionId(''); }} onPosition={setPositionId}
              errors={{ side: fieldErrors.side, departmentId: fieldErrors.departmentId, positionId: fieldErrors.positionId }} />
            <Select label="Reports to" showLabel size="md" value={managerId} onChange={setManagerId} placeholder="No manager"
              options={managerOptions(staff)} />
            <div className="text-meta text-muted-ink leading-[1.5]">
              Works on closes the other side’s screens; the department and position set their permissions. The reporting line is for escalation and rosters only. A cleaner or technician added here is on HR &gt; Employees too. Owners are added from their own record under Owners.
            </div>
          </form>
          {lastTempPassword && (
            <div className="mt-4 py-3 px-3.5 rounded-control bg-page border border-solid border-line">
              <div className="text-meta text-muted-ink">Temporary password for {lastTempPassword.name}</div>
              <div className="text-heading font-semibold font-mono mt-1">{lastTempPassword.password}</div>
            </div>
          )}
        </Modal>
      )}

      {/* ------------------------------- Edit modal ------------------------------- */}
      {editing && (
        <Modal
          width={editing.role === 'owner' ? 460 : 640}
          title={`Edit ${personName(editing.fullName)}`}
          sub="Change the roles, reporting line or status."
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
              <Button variant="primary" size="sm" type="submit" form="edit-form" loading={busy}>Save changes</Button>
            </>
          }
        >
          <form id="edit-form" onSubmit={submitEdit} className="flex flex-col gap-4">
            <Field label="Full name" value={editName} onChange={e => setEditName(e.target.value)} error={editErrors.fullName} />
            {!isFieldLogin(editing) && <Field label="Email" type="email" value={editEmail} onChange={e => setEditEmail(e.target.value)} error={editErrors.email}
              disabled={editing.role === 'owner' || (editing.role === 'management' && editing.id !== me?.id)}
              help={editing.role === 'owner' ? 'Change it on their profile under Owners.' : editing.role === 'management' && editing.id !== me?.id ? 'Only they can change this email.' : undefined} />}
            {(editing.role === 'owner' || isFieldLogin(editing)) && <PhoneInput label="Phone" value={editPhone} onChange={setEditPhone} error={editErrors.phone} />}
            {editing.role !== 'owner' && <PlaceFields departments={editDepartmentsOf(editing)} side={editSide} onSide={setEditSide} departmentId={editDepartmentId} positionId={editPositionId}
              onDepartment={v => { setEditDepartmentId(v); setEditPositionId(''); }} onPosition={setEditPositionId}
              locked={editing.role === 'management' && editing.id !== me?.id ? 'Only they can change their department and position.' : undefined}
              errors={{ side: editErrors.side, departmentId: editErrors.departmentId, positionId: editErrors.positionId }} />}
            {editTakesExtras && (
              <ExtraRolesField departments={departments} mainPositionId={editPositionId} value={editExtras} onChange={setEditExtras} error={editErrors.extraPositionIds} />
            )}
            {editing.role !== 'owner' && (editPlaceChanged || editExtrasChanged) && (
              <span className={cx('text-meta', TONE.warning.text)}>
                Changing the roles changes this person’s permissions and menu on their next click.
              </span>
            )}
            <div className="flex flex-col gap-1.5">
              <Select label="Reports to" showLabel size="md" value={editManager} onChange={setEditManager} placeholder="No manager"
                options={managerOptions(staff, editing.id, editing.managerId)} />
              <span className="text-meta text-muted-ink">Reporting line only. It does not grant or remove any access.</span>
            </div>
            <label htmlFor="ed-active" className="flex items-center gap-2 cursor-pointer">
              <input id="ed-active" type="checkbox" checked={editActive} onChange={e => setEditActive(e.target.checked)} className="w-4 h-4" />
              <span className="text-copy">Account is active</span>
            </label>
          </form>
          <div className="mt-4 flex flex-col gap-3">
            <HistoryDisclosure entity="users" id={editing.id} />
          </div>
        </Modal>
      )}

      {/* ------------------------------- Quick view ------------------------------- */}
      <Drawer open={!!viewing} onClose={() => setViewingId(null)} width={448}>
        {viewing && (
          <UserQuickView u={viewing} roles={rolesOf(viewing)} side={viewing.role === 'owner' ? null : sideValueOf(viewing)}
            manager={viewing.managerId ? nameById[viewing.managerId] ?? null : null}
            actions={actionsFor(viewing).filter(a => QUICK_KEYS.has(a.key))}
            onCopy={copyEmail} onClose={() => setViewingId(null)} />
        )}
      </Drawer>

      <ConfirmDialog spec={confirm} busy={busy} onClose={() => setConfirm(null)} />

      {resetLink && (
        <Modal
          title={`Reset link for ${resetLink.email}`}
          sub="For when the reset email cannot reach them. Send it to the person directly; it works once and expires in 60 minutes. It is shown only now."
          onClose={() => setResetLink(null)}
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={copyResetLink}>Copy link</Button>
              <Button variant="primary" size="sm" onClick={() => setResetLink(null)}>Done</Button>
            </>
          }
        >
          <input readOnly value={resetLink.link} aria-label="Reset link" onFocus={e => e.currentTarget.select()}
            className="w-full box-border rounded-control border border-solid border-line bg-page px-2.5 py-2 font-mono text-caption" />
        </Modal>
      )}

      {tempShown && (
        <Modal
          title={`Temporary password for ${tempShown.name}`}
          sub="Give this to them in person or by a private message. It is shown only now; close this box and it cannot be seen again."
          onClose={() => setTempShown(null)}
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => {
                navigator.clipboard?.writeText(tempShown.password).then(
                  () => toast({ tone: 'success', title: 'Copied.' }),
                  () => toast({ tone: 'warning', title: 'Could not copy. Select the password and copy it by hand.' }));
              }}>Copy password</Button>
              <Button variant="primary" size="sm" onClick={() => setTempShown(null)}>Done</Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <div className="py-3 px-3.5 rounded-control bg-page border border-solid border-line">
              <div className="text-meta text-muted-ink">Sign in as {tempShown.email} with</div>
              <div className="text-heading font-semibold font-mono mt-1 select-all break-all">{tempShown.password}</div>
            </div>
            <span className="text-meta text-muted-ink leading-[1.5]">
              {tempShown.note}
            </span>
          </div>
        </Modal>
      )}

      {/* ---------------------------- Edit org modal ---------------------------- */}
      {orgOpen && (
        <Modal
          title="Edit organisation structure"
          sub="Set who each person reports to. This is the reporting line for escalation and rosters — it is not a permission source."
          width={520}
          onClose={() => setOrgOpen(false)}
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setOrgOpen(false)} disabled={busy}>Cancel</Button>
              <Button variant="primary" size="sm" type="submit" form="org-form" loading={busy}>Save structure</Button>
            </>
          }
        >
          <form id="org-form" onSubmit={submitOrg} className="flex flex-col gap-3">
            {staff.map(s => (
              <div key={s.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 items-center">
                <div className="flex flex-col gap-px min-w-0">
                  <span className="text-copy font-medium whitespace-nowrap overflow-hidden text-ellipsis">{personName(s.fullName)}</span>
                  <span className="text-caption text-muted-ink">{jobLine(s) || 'No department'}</span>
                </div>
                <Select label={`Manager for ${personName(s.fullName)}`} size="md" value={orgDraft[s.id] ?? ''}
                  onChange={v => setOrgDraft(d => ({ ...d, [s.id]: v }))} placeholder="No manager"
                  options={staff.filter(o => o.id !== s.id).map(o => ({ value: o.id, label: personName(o.fullName) }))} />
              </div>
            ))}
          </form>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------ forms ------------------------------ */
function positionProblemOf(department: Department | undefined, positionId: string): string | null {
  if (!department || positionId) return null;
  return department.positions.length === 0 ? `${department.name} has no positions yet. Add one under Permissions > Setup first.` : 'Pick a position.';
}

function PlaceFields({ departments, side, onSide, departmentId, positionId, onDepartment, onPosition, errors, locked }: {
  departments: Department[]; side: UserSide; onSide: (s: UserSide) => void; departmentId: string; positionId: string;
  onDepartment: (id: string) => void; onPosition: (id: string) => void;
  errors: { side?: string; departmentId?: string; positionId?: string };
  /** Why the department and position cannot be changed here. */
  locked?: string;
}) {
  const offered = departments;
  const dept = offered.find(d => d.id === departmentId);
  const hasNoPositions = !!dept && dept.positions.length === 0;
  const pickDepartment = (id: string) => {
    onDepartment(id);
    const picked = offered.find(d => d.id === id);
    if (picked && picked.side !== 'both') onSide(picked.side);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
        <div className="flex flex-col gap-1">
          <Select label="Department" showLabel size="md" value={departmentId} onChange={pickDepartment} placeholder="Pick a department" disabled={!!locked}
            options={offered.map(d => ({ value: d.id, label: d.name }))} />
          {errors.departmentId && <span className={cx('text-meta', TONE.critical.text)}>{errors.departmentId}</span>}
        </div>
        <div className="flex flex-col gap-1">
          <Select label="Position" showLabel size="md" value={positionId} onChange={onPosition} placeholder="Pick a position" disabled={!!locked || !dept || hasNoPositions}
            options={(dept?.positions ?? []).map(p => ({ value: p.id, label: p.name }))} />
          {errors.positionId && !hasNoPositions && <span className={cx('text-meta', TONE.critical.text)}>{errors.positionId}</span>}
        </div>
      </div>
      {locked && <span className="text-meta text-muted-ink">{locked}</span>}
      {dept && <span className="text-meta text-muted-ink">{departmentNote(dept)}</span>}
      {dept?.side === 'both' && (
        <div className="flex flex-col gap-1.5">
          <span className="text-meta font-medium text-ink">Works on</span>
          <Segmented label="Works on" value={side} onChange={onSide} options={SIDE_OPTIONS.map(o => ({ key: o.value, label: o.label }))} />
          <span className="text-meta text-muted-ink">{dept.name} covers both companies, so pick which one this person works on.</span>
        </div>
      )}
      {dept && dept.side !== 'both' && <span className="text-meta text-muted-ink">Works on {sideLabel(dept.side)}, like everyone in {dept.name}.</span>}
      {errors.side && <span className={cx('text-meta', TONE.critical.text)}>{errors.side}</span>}
      {hasNoPositions && (
        <div role="alert" className={cx('flex items-start gap-2 py-2.5 px-3 rounded-control border border-solid text-meta', TONE.warning.bg, TONE.warning.border, TONE.warning.text)}>
          <Icon name="AlertTriangle" size="sm" />
          <span>{dept.name} has no positions yet. Add one under Permissions &gt; Setup first, then pick it here.</span>
        </div>
      )}
      {offered.length === 0 && <span className="text-meta text-muted-ink">No department yet. Add one under Permissions, Setup.</span>}
    </div>
  );
}

/* ------------------------------ quick view ------------------------------ */
const QUICK_KEYS = new Set(['edit', 'invite', 'off', 'on']);

function QuickRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-3 py-2.5 [border-bottom:1px_solid_var(--color-line-soft)] max-md:grid-cols-1 max-md:gap-1">
      <dt className="text-meta text-muted-ink">{label}</dt>
      <dd className="m-0 text-copy text-ink min-w-0">{children}</dd>
    </div>
  );
}

/** What a row click opens: the person's details in one place, and the everyday actions. The rest stay in the row's "..." menu. */
function UserQuickView({ u, roles, side, manager, actions, onCopy, onClose }: {
  u: Row; roles: readonly RoleLabel[]; side: UserSide | null; manager: string | null;
  actions: RowAction[]; onCopy: (email: string) => void; onClose: () => void;
}) {
  const s = status(u);
  const email = hasRealEmail(u.email) ? u.email : null;
  return (
    <>
      <div className="flex items-start gap-3 px-6 pt-[18px] pb-4 [border-bottom:1px_solid_var(--color-line-soft)]">
        <span className="w-10 h-10 flex-none rounded-full grid place-items-center text-copy font-semibold bg-muted text-ink-2">{initials(u.fullName)}</span>
        <div className="flex flex-col items-start gap-1.5 min-w-0 flex-1">
          <h2 className="m-0 text-title font-semibold truncate">{personName(u.fullName)}</h2>
          <StatusBadge tone={s.tone} label={s.label} size="sm" strong />
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <dl className="m-0 px-6 py-2 grow">
        <QuickRow label="Email">
          {email ? (
            <span className="flex items-center gap-2 min-w-0">
              <span className="break-all">{email}</span>
              <button type="button" onClick={() => onCopy(email)} aria-label="Copy email"
                className="flex-none w-8 h-8 max-md:w-11 max-md:h-11 grid place-items-center rounded-control border-none bg-transparent text-muted-ink cursor-pointer hover:bg-muted hover:text-ink">
                <Icon name="Copy" size="sm" />
              </button>
            </span>
          ) : <span className="text-muted-ink">No email (signs in with a PIN)</span>}
        </QuickRow>
        <QuickRow label="Phone">{u.phone || <span className="text-muted-ink">Not set</span>}</QuickRow>
        <QuickRow label="Employee ID">{u.employeeId || <span className="text-muted-ink">Not set</span>}</QuickRow>
        <QuickRow label="Company">{side ? <CompanyBadges side={side} /> : <span className="text-muted-ink">Owner portal</span>}</QuickRow>
        <QuickRow label={roles.length > 1 ? 'Roles' : 'Role'}><RoleBadges roles={roles} shown={roles.length} /></QuickRow>
        <QuickRow label="Reports to">{manager ?? <span className="text-muted-ink">No manager</span>}</QuickRow>
        <QuickRow label="Last sign-in">
          {u.lastLoginAt ? dateTime(u.lastLoginAt) : <span className="text-muted-ink">{isInvited(u) && u.lastInvitedAt ? `Never. Invited ${date(u.lastInvitedAt)}` : 'Never'}</span>}
        </QuickRow>
      </dl>
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2 px-6 py-4 [border-top:1px_solid_var(--color-line-soft)]">
          {actions.map(a => (
            <Button key={a.key} size="sm" variant={a.danger ? 'danger' : a.key === 'edit' ? 'primary' : 'secondary'}
              icon={<Icon name={a.icon} size="sm" />} onClick={() => { onClose(); a.run(); }}>
              {a.key === 'edit' ? 'Edit roles' : a.label}
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

/* --------------------------- org chart render --------------------------- */
function OrgChart({ staff, nameById }: { staff: Row[]; nameById: Record<string, string> }) {
  // Grouped by each person's place in the reporting line, not by how deep they sit: someone with no
  // manager set is not leadership unless people report to them. `staff` is active accounts only.
  const directReports = (id: string) => staff.filter(s => s.managerId === id).length;
  const hasManager = (u: Row) => !!u.managerId && staff.some(s => s.id === u.managerId);

  const levels: { label: string; people: Row[] }[] = [
    { label: 'Leadership', people: [] },
    { label: 'Managers', people: [] },
    { label: 'Team', people: [] },
  ];
  for (const u of staff) {
    levels[directReports(u.id) === 0 ? 2 : hasManager(u) ? 1 : 0].people.push(u);
  }

  return (
    <div className="flex flex-col gap-5">
      {levels.filter(l => l.people.length).map(l => (
        <div key={l.label} className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="text-caption font-semibold tracking-[0.06em] uppercase text-muted-ink">{l.label}</span>
            <span className="flex-1 h-px bg-[var(--color-line-soft)]" />
          </div>
          <div className="flex gap-3 flex-wrap">
            {l.people.map(p => {
              const reports = directReports(p.id);
              const manager = p.managerId ? nameById[p.managerId] : null;
              const meta = reports > 0
                ? plural(reports, 'direct report')
                : manager ? `Reports to ${manager}` : 'No manager set';
              return (
                <div key={p.id} className={cx('min-w-[188px] py-3 px-4 rounded-card border border-solid border-line bg-card flex flex-col gap-2', ORG_ACCENT[avatarTone(p)])}>
                  <div className="flex items-center gap-2.5">
                    <span className={cx('w-8 h-8 flex-none rounded-full grid place-items-center text-caption font-semibold', 'bg-muted text-muted-ink')}>
                      {initials(p.fullName)}
                    </span>
                    <div className="flex flex-col gap-px min-w-0">
                      <span className="text-copy font-semibold whitespace-nowrap">{personName(p.fullName)}</span>
                      <span className="text-caption text-muted-ink whitespace-nowrap" title={jobLine(p)}>{jobLine(p) || 'No department'}</span>
                    </div>
                  </div>
                  {meta && <span className="text-caption text-muted-ink">{meta}</span>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
