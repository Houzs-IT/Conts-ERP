import { type Env, all } from './db';
import { sideKey, engineSet } from './reviewSide';

export type Level = 'none' | 'view' | 'edit' | 'full';
export const LEVELS: Level[] = ['none', 'view', 'edit', 'full'];
const RANK: Record<Level, number> = { none: 0, view: 1, edit: 2, full: 3 };
/** A module's own setting: 'inherit' follows its category's baseline, a level overrides it. */
export type Setting = Level | 'inherit';
export const isLevel = (v: unknown): v is Level => typeof v === 'string' && (LEVELS as string[]).includes(v);
export const isSetting = (v: unknown): v is Setting => v === 'inherit' || isLevel(v);

export interface Area {
  key: string; label: string; group: string;
  /** First segment under /api that belongs to this area. */
  api: string[];
  /** Management-only today: any access to it carries the management-only actions inside it. */
  managed?: boolean;
  /** Kept for the Permissions chart's wording. Reads are refused at "No access" in every area now; the few
   *  reads other screens share across areas are listed in SHARED_READS instead. */
  strictRead?: boolean;
  /** Given one by one: no category baseline reaches it, and the group's ticks on Users and roles leave it alone. Only a
   *  setting of its own, for a person, a position or a department, opens it (owner statement close part 2b: chew gives
   *  the lock powers to the colleagues who do each part, "lock 的功能我会自己assign 去相关做的同事去lock"). */
  ownGrant?: boolean;
  /** Off the Permissions chart: its pages are switched off for everyone (SWITCHED_OFF_AREAS in src/lib/navigation.ts). */
  hidden?: boolean;
  // Its handlers ask session.manage for every write, so Edit would act as View: the chart offers no Edit box.
  noEdit?: boolean;
  tickAt?: 'view' | 'edit';
  // Where the chart draws it, never what it opens: resolveFor reads its own rules only.
  under?: string;
}

/** Which side of the business an account works on (migration 0143): The Conts is rental, Dream Crafter the supply
 *  chain. A side only closes the other side's areas; it never opens what the role does not allow. */
export type Side = 'conts' | 'dream_crafter' | 'both';
export const SIDES: Side[] = ['conts', 'dream_crafter', 'both'];
export const isSide = (v: unknown): v is Side => typeof v === 'string' && (SIDES as string[]).includes(v);

/** A department on one side puts everyone in it on that side; in a department on both sides the person's own
 *  "Works on" choice (users.side) decides. SQL for one row of users `u` joined to its department `d`. */
export const sideSql = (u: string, d: string) => `CASE WHEN ${d}.side IN ('conts', 'dream_crafter') THEN ${d}.side ELSE COALESCE(${u}.side, 'both') END`;
/** The company a role is narrowed to for one person: their own pick when the department works for both companies, so a
 *  Sales person put on The Conts gets only The Conts' part of the Sales role. A one-company department narrows nothing. */
const narrowedSideSql = (u: string, d: string) => `CASE WHEN ${d}.side = 'both' THEN COALESCE(${u}.side, 'both') ELSE 'both' END`;
/** sideSql over every role the person holds (migration 0349): roles on different sides give 'both'. Only once
 *  userRolesReady says the table is there. */
export const sideWithRolesSql = (u: string, d: string): string =>
  `CASE WHEN EXISTS (SELECT 1 FROM user_roles ur JOIN positions rp ON rp.id = ur.position_id JOIN departments rd ON rd.id = rp.department_id
     WHERE ur.user_id = ${u}.id AND ${sideSql(u, 'rd')} <> ${sideSql(u, d)}) THEN 'both' ELSE ${sideSql(u, d)} END`;

// hasColumn's cache, kept here because auth.ts imports this file.
const userRolesSeen: { real?: true | number; review?: true | number } = {};
/** Migration 0349: extra roles. Before it runs everyone has their one department and position. */
export async function userRolesReady(env: Env): Promise<boolean> {
  const side = sideKey(env), seen = userRolesSeen[side];
  if (seen === true) return true;
  if (typeof seen === 'number' && Date.now() - seen < 60_000) return false;
  const [row] = await all<{ n: number }>(env,
    `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'pos' AND table_name = 'user_roles'`);
  const found = Number(row?.n ?? 0) > 0;
  userRolesSeen[side] = found ? true : Date.now();
  return found;
}
/** Whether a person may be put on `side` in a department on `departmentSide`: only a Both department leaves the choice. */
export const sideFits = (departmentSide: Side, side: Side) => departmentSide === 'both' || departmentSide === side;

/** The area groups each side closes: for accounts without role rules (owners, field), and for a desk role narrowed to
 *  one company by the person's own pick (narrowedSideSql). Finance and System are on neither list, so they follow the role. Projects is on
 *  neither since 23 Nov 2026: The Conts people see The Conts brand's projects (migration 0364). Each side's
 *  groups match its sidebar sections: Dream Crafter's since 26 Oct 2026 (migration 0172), The Conts' since 30 Oct 2026
 *  (migration 0182 moved the stored rules). */
const CLOSED_BY_SIDE: Record<Side, string[]> = {
  conts: ['Service cases', 'Supply chain'],
  dream_crafter: ['Home', 'Reservations', 'Operations', 'HR', 'Units', 'Growth'],
  both: [],
};
/** Management always sees both sides, so nobody can lock the system out of one. */
export const closedBySide = (kind: DepartmentKind, side: Side, group: string): boolean => kind !== 'management' && CLOSED_BY_SIDE[side].includes(group);
const offSide = (kind: DepartmentKind, side: Side, area: Area): boolean => closedBySide(kind, side, area.group);

// The Conts' groups are its sidebar sections, in menu order (owner, 30 Oct 2026), and each area sits in the section
// its pages are in. Areas whose pages sat in two sections were split: Pricing and reviews off Performance,
// Automations off Messages, Reports off Finance (migration 0182 copied their stored rules). The Reports section left the
// menu (12 Nov 2026): Portfolio and Performance moved to Home, Reports to Units (migration 0318 pinned their levels).
export const AREAS: Area[] = [
  { key: 'dashboard', label: 'Dashboard', group: 'Home', api: ['dashboard'] },
  { key: 'portfolio', label: 'Portfolio', group: 'Home', api: ['portfolio'], managed: true, strictRead: true },
  { key: 'performance', label: 'Performance', group: 'Home', api: ['analytics', 'showcase'] },
  // Reservations arrive from the channels through the API; finance reads them but does not create or change them (owner, 11 Oct 2026).
  { key: 'calendar', label: 'Calendar', group: 'Reservations', api: ['blocks'] },
  { key: 'reservations', label: 'Reservations', group: 'Reservations', api: ['reservations', 'guest-documents'] },
  { key: 'guests', label: 'Guests', group: 'Reservations', api: ['guests'] },
  { key: 'operations', label: 'Today', group: 'Operations', api: ['operations'] },
  { key: 'cleaning', label: 'Cleaning', group: 'Operations', api: ['housekeeping', 'tasks'] },
  { key: 'cleaningPay', label: 'Cleaner pay', group: 'Operations', api: [], ownGrant: true, tickAt: 'view' },
  { key: 'cleaningBilling', label: 'Cleaning: outside billing', group: 'Operations', api: [], ownGrant: true },
  { key: 'cleaningPrices', label: 'Set cleaning prices', group: 'Operations', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'maintenance', label: 'Maintenance', group: 'Operations', api: ['maintenance'] },
  // Changing the maintenance job list and its prices (migration 0459): management only, unless given (chew, 9 Dec 2026,
  // "只有管理层"). The rest of the office reads the list through Maintenance.
  { key: 'maintenanceJobList', label: 'Maintenance job list', group: 'Operations', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  // On a contractor job: what we pay the contractor, the quote and who pays, and so its close (stage 4 of the task flow):
  // management only, unless given (chew, 9 Dec 2026 "只有管理层", the money model confirmed 10 Dec 2026). The rest of the
  // office names the contractor and the visit; the handlers check it (isContractorJob in maintenance.ts).
  { key: 'maintenanceOutsource', label: 'Contractor jobs: price and who pays', group: 'Operations', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  // Field staff's HR record: IC, bank, salary and statutory (PLAN-hr-employees.md). Its own group so Operations staff do
  // not see pay by default. The cleaner and technician rosters themselves stay under Operations.
  { key: 'hr', label: 'Employees', group: 'HR', api: ['employees', 'attendance', 'punch-sites', 'leaves', 'payroll', 'working-hours', 'penalties', 'labor-cost'], strictRead: true },
  // The yearly unit report. Its figures are Finance's, so it stays management-only like Finance.
  { key: 'reports', label: 'Unit report: yearly and YGRR', group: 'Units', api: [], managed: true, strictRead: true },
  { key: 'properties', label: 'Units', group: 'Units', api: ['properties', 'units', 'unit-layout-types', 'unit-bed-sizes', 'contract-types', 'inventory', 'access-credentials', 'residence-rules', 'lettings'], noEdit: true },
  { key: 'scheduledChanges', label: 'Scheduled changes', group: 'Units', api: [] },
  { key: 'agentToLet', label: 'Agent to let', group: 'Units', api: [], noEdit: true },
  { key: 'unitSettings', label: 'Unit settings', group: 'Units', api: [], noEdit: true },
  // ownGrant keeps Pass key closed until it is given person by person; Full also reveals codes.
  { key: 'passKeys', label: 'Pass key', group: 'Units', api: [], ownGrant: true },
  { key: 'owners', label: 'Owners', group: 'Units', api: ['owners', 'banks'], noEdit: true },
  { key: 'contracts', label: 'Contracts', group: 'Units', api: ['contracts'], noEdit: true },
  { key: 'deductions', label: 'Deductions', group: 'Units', api: [], managed: true, strictRead: true },
  // Owner statement close (chew, 11 Nov 2026): each month's owner statements locked in stages, unit by unit. The page is its
  // own area; locking each stage and unlocking are separate powers chew gives person by person ("lock 的功能我会自己
  // assign 去相关做的同事去lock"). Migrations 0302 and 0303 closed them for every department until management opens them.
  { key: 'lockIncome', label: 'Lock income', group: 'Units', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  { key: 'lockDeductions', label: 'Lock deductions', group: 'Units', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  { key: 'lockO2', label: 'Lock O2', group: 'Units', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  { key: 'unlockStep', label: 'Unlock a step', group: 'Units', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  // Owner statement close part 3 (chew, 11 Nov 2026: "final 解锁权限我也能assign"): making a statement final and unlocking
  // a final one are powers of their own, given one by one like the locks.
  { key: 'makeFinal', label: 'Make final', group: 'Units', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  { key: 'unlockFinal', label: 'Unlock final', group: 'Units', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  { key: 'serviceCases', label: 'Service cases', group: 'Service cases', api: [] },
  { key: 'serviceMetrics', label: 'Quality metrics', group: 'Service cases', api: [] },
  // Picker lists and SLA lead times; changing them needs Full, as it did on Service cases.
  { key: 'serviceSettings', label: 'Case settings', group: 'Service cases', api: [] },
  { key: 'serviceMyCases', label: 'My cases', group: 'Service cases', api: [] },
  { key: 'projects', label: 'Projects', group: 'Projects', api: [] },
  { key: 'projectDefects', label: 'Defects', group: 'Projects', api: [] },
  { key: 'projectHandover', label: 'Handover checklists', group: 'Projects', api: [] },
  // Cost and profit: the engine opens it at Full only, as the menu does.
  { key: 'projectFinances', label: 'Finances', group: 'Projects', api: [] },
  // Brands, event types, crews, venues and the other lists; Full only, as it was on Projects. Calendar stays with Projects:
  // it reads the same board as the Projects list.
  { key: 'projectSettings', label: 'Project settings', group: 'Projects', api: [] },
  // The engine's projects.design.override: skip 3D or 2D, a 4th amendment, change a stage's days. Edit or Full opens it.
  // Given one by one, so Full on Projects never reaches it.
  { key: 'designOverride', label: 'Design overrides', group: 'Projects', api: [], ownGrant: true, tickAt: 'edit' },
  // Opens no page: the engine reads every person's level from the public.conts_project_pic view to fill the PIC list.
  { key: 'projectPic', label: 'Project PIC', group: 'Projects', api: [], ownGrant: true, tickAt: 'edit' },
  // Each salesperson's own commission (owner, 25 Nov 2026: "sales 才有这个"). Migration 0376 opens it for the Sales
  // department only; the engine answers each person with their own share whatever the menu shows.
  // vocab-ok: a salesperson's commission on renovation sales, not the channel's service fee
  { key: 'myCommission', label: 'My commission', group: 'Supply chain', api: [] },
  { key: 'scSales', label: 'Sales orders', group: 'Supply chain', api: ['sales-orders', 'customers'] },
  { key: 'scQuotations', under: 'scSales', label: 'Quotations', group: 'Supply chain', api: [] },
  { key: 'scPackages', under: 'scSales', label: 'Packages', group: 'Supply chain', api: [] },
  { key: 'scVariationOrders', under: 'scSales', label: 'VO', group: 'Supply chain', api: [] },
  { key: 'scDeliveryOrders', under: 'scSales', label: 'Delivery orders', group: 'Supply chain', api: [] },
  { key: 'scDeliveryReturns', under: 'scSales', label: 'Delivery returns', group: 'Supply chain', api: [] },
  { key: 'soPickSalesperson', under: 'scSales', label: 'Pick another salesperson', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'soSeeAllOrders', under: 'scSales', label: "See every salesperson's orders", group: 'Supply chain', api: [], ownGrant: true, tickAt: 'view' },
  { key: 'renoTerms', under: 'scSales', label: 'Payment terms and letterheads', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  // Today only Full everywhere holds these engine keys; each starts unticked for everyone.
  { key: 'renoTermsSigned', under: 'scSales', label: 'Change payment terms on signed orders', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'soPriceOverride', under: 'scSales', label: 'Override line price', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'soRemoveProcessingDate', under: 'scSales', label: 'Remove processing date', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'renoBillOwn', under: 'scSales', label: 'Bill own renovation instalments', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'scInvoices', label: 'Invoices and payments', group: 'Supply chain', api: ['payment-vouchers', 'purchase-invoices', 'sales-invoices', 'unbilled-deliveries', 'accounting'], managed: true, strictRead: true },
  { key: 'scConsignment', label: 'Consignment', group: 'Supply chain', api: [], hidden: true },
  { key: 'scProcurement', label: 'Procurement', group: 'Supply chain', api: ['product-models', 'categories', 'fabrics', 'suppliers', 'purchase-orders'] },
  // Split off Procurement and Warehouse: each is one engine page (engine/backend/src/conts/access.ts SUB_AREAS).
  { key: 'scProducts', under: 'scProcurement', label: 'Products', group: 'Supply chain', api: [] },
  { key: 'skuCreate', under: 'scProducts', label: 'Create SKUs', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'skuEdit', under: 'scProducts', label: 'Edit SKUs', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'productSetupEdit', under: 'scProducts', label: 'Change product setup', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'scSuppliers', under: 'scProcurement', label: 'Suppliers', group: 'Supply chain', api: [] },
  { key: 'scGoodsReceipt', under: 'scProcurement', label: 'Goods receipt', group: 'Supply chain', api: [] },
  { key: 'poAmendRaise', under: 'scProcurement', label: 'Raise PO amendment', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'poAmendApprove', under: 'scProcurement', label: 'Approve PO amendment', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  { key: 'scProduction', under: 'scProcurement', label: 'Production', group: 'Supply chain', api: [] },
  { key: 'scHinlimStock', label: 'Hinlim stock status', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'view' },
  { key: 'scTransportPlan', label: 'Transportation', group: 'Supply chain', api: ['delivery-zones', 'driver-leave', 'drivers', 'fleet-health', 'coverage-fleet', 'vehicles', 'threepl-companies', 'rate-cards'] },
  { key: 'scWarehouse', label: 'Warehouse', group: 'Supply chain', api: [] },
  { key: 'scStockAdjustments', under: 'scWarehouse', label: 'Stock adjustments', group: 'Supply chain', api: [] },
  { key: 'scStockTransfers', under: 'scWarehouse', label: 'Transfers', group: 'Supply chain', api: [] },
  { key: 'scStockTakes', under: 'scWarehouse', label: 'Stock take', group: 'Supply chain', api: [] },
  { key: 'stockTakeSupervise', under: 'scStockTakes', label: 'Supervise stock takes', group: 'Supply chain', api: [], ownGrant: true, tickAt: 'edit' },
  // 'owner': the owner portal's endpoints, which finance and management also open as an owner (?ownerId=).
  { key: 'finance', label: 'Finance', group: 'Finance', api: ['finance', 'expenses', 'statements', 'payouts', 'approvals', 'owner'], managed: true, strictRead: true },
  // The company ledger in the engine (finance phase 1): no Property OS routes, sent to the engine at sign-on.
  // Operations managers read the rest of Finance but never the company books.
  { key: 'ledger', label: 'Ledger', group: 'Finance', api: [], managed: true, strictRead: true },
  // Airbnb's payments matched to the bookings (chew, 10 Nov 2026). Migration 0258 closed it for every department until
  // management opens it (chew: "到时我才给权限"), so no Finance baseline reaches it.
  { key: 'airbnbRecon', label: 'Airbnb reconciliation', group: 'Finance', api: ['airbnb-recon'], managed: true, strictRead: true },
  // Staff claims with a line on a flagged Renovation sub-department wait here before finance. Reviewing writes, so a
  // view level does not count (mayReviewRenoClaims). Given one by one; management always has it.
  { key: 'renoClaimReview', label: 'Review renovation claims', group: 'Finance', api: [], managed: true, ownGrant: true, tickAt: 'edit' },
  { key: 'pricing', label: 'Pricing', group: 'Growth', api: ['pricing', 'rates'], noEdit: true },
  { key: 'reviews', label: 'Reviews', group: 'Growth', api: ['reviews'] },
  // Messages sat under Reservations from 30 Oct to 2 Nov 2026; migration 0200 pinned its stored levels when it moved here.
  { key: 'comms', label: 'Messages', group: 'Growth', api: ['messages'] },
  { key: 'automations', label: 'Automations', group: 'Growth', api: ['automations'], noEdit: true },
  // The shared email inbox (CONTS-0004): engine screens only, sent to the engine at sign-on like the Ledger. Its own
  // category, so no existing baseline opens it: management has it, everyone else waits until they are given it.
  { key: 'mail', label: 'Mail Center', group: 'Mail', api: [] },
  // The user list is read by management and operations managers only (functions/api/users), so finance admins start at none.
  { key: 'users', label: 'Users and roles', group: 'System', api: ['users', 'departments'], managed: true },
  { key: 'integrations', label: 'Integrations', group: 'System', api: ['integrations'], managed: true },
  { key: 'settings', label: 'Settings', group: 'System', api: ['settings'], managed: true },
  // Who changed what, across the whole system. The key is older than the name: this was System health until that moved to
  // IT Support (1 Jan 2027), and stored permissions carry it.
  { key: 'health', label: 'History', group: 'System', api: ['system', 'audit'], managed: true },
  // Adding and changing the meeting rooms every company shares (functions/_lib/meetingsHub.ts). Booking needs nothing:
  // every desk person books. Given one by one, so no System baseline opens it; management always has it.
  // vocab-ok: meeting rooms shared with Houzs and Hookka, not rental units
  { key: 'meetingRooms', label: 'Manage meeting rooms', group: 'System', api: [], managed: true, ownGrant: true, tickAt: 'view' },
];

const BY_KEY = new Map(AREAS.map(a => [a.key, a]));
const BY_API = new Map(AREAS.flatMap(a => a.api.map(s => [s, a] as const)));
/** The categories in chart order. A category baseline is stored in access_rules under the area key `group:<name>`. */
export const GROUPS: string[] = [...new Set(AREAS.map(a => a.group))];
export const groupKey = (group: string): string => `group:${group}`;
const GROUP_KEYS = new Set(GROUPS.map(groupKey));

/**
 * Permissions by department, position and user (migration 0145, PLAN.md). accessFor and levelsFor follow these.
 * Rules are keyed by area key, or `group:<Category>` for a category baseline.
 */
export type PermissionLevel = Level;
export type DepartmentKind = 'management' | 'staff' | 'cleaning' | 'maintenance';
/** The hidden role a department's kind gives its people (PLAN.md). The role stays on the session because the field
 *  app, the owner portal and the management guards still branch on it; nobody picks it any more. */
export const roleForKind = (kind: DepartmentKind): string =>
  kind === 'management' ? 'management' : kind === 'cleaning' ? 'housekeeper' : kind === 'maintenance' ? 'technician' : 'operations_staff';
export const isKind = (v: unknown): v is DepartmentKind => v === 'management' || v === 'staff' || v === 'cleaning' || v === 'maintenance';
/** Cleaning and Maintenance hold the cleaners' and technicians' logins, which are managed on HR > Employees only (owner,
 *  23 Oct 2026): no department screen or user form creates one, moves anyone into or out of one, or changes its kind. */
export const isFieldKind = (kind: DepartmentKind): boolean => kind === 'cleaning' || kind === 'maintenance';
export const needsPosition = (kind: DepartmentKind): boolean => kind !== 'management';
/** Where a person's level in an area comes from. 'fixed': management, always Full. 'none': nothing sets it. */
export type Origin = 'department' | 'position' | 'user' | 'fixed' | 'none';
export type RuleMap = ReadonlyMap<string, Setting>;
export interface DepartmentRules { rules: RuleMap }
export interface PositionRules { rules: RuleMap }
export interface UserOverrides { rules: RuleMap }
export interface RoleRules { department: DepartmentRules; position: PositionRules; narrowedTo?: Side }
/** `department` / `position`: the person's main role. `extra`: their other roles (migration 0349). */
export interface Rules extends RoleRules { user: UserOverrides; extra?: readonly RoleRules[] }
export interface Who { userId: string; departmentId: string | null; positionId: string | null; kind: DepartmentKind }
export interface Resolution { level: PermissionLevel; origin: Origin }

const noRules: Rules = { department: { rules: new Map() }, position: { rules: new Map() }, user: { rules: new Map() } };
const levelIn = (rules: RuleMap, key: string): PermissionLevel | null => {
  const v = rules.get(key);
  return isLevel(v) ? v : null;
};

/**
 * One person's level in one area. Management is Full and cannot be changed; cleaning and maintenance have no desk
 * areas. Everyone else: the area's own setting at user, then position, then department; then the category baseline at
 * position, then department; then No access. An area setting at any tier beats every baseline, so a door a department
 * closes explicitly stays closed. 'inherit' counts as not set. A role whose department is on one company gives nothing
 * in the other company's categories; the person's own setting still does.
 * A person with extra roles gets the highest level any one role gives. Their own setting comes first in every role, so
 * it still decides when set; one role's No access does not close what another role opens.
 */
export function resolveFor(rules: Rules, who: Pick<Who, 'kind'>, area: Area): Resolution {
  if (who.kind === 'management') return { level: 'full', origin: 'fixed' };
  if (who.kind !== 'staff') return { level: 'none', origin: 'none' };
  return [rules, ...(rules.extra ?? []).map(role => ({ ...role, user: rules.user }))]
    .map(role => resolveRole(role, area))
    .reduce((best, r) => (RANK[r.level] > RANK[best.level] ? r : best));
}

function resolveRole(rules: Rules, area: Area): Resolution {
  const group = groupKey(area.group);
  const areaSteps: [Origin, RuleMap, string][] = [['position', rules.position.rules, area.key], ['department', rules.department.rules, area.key]];
  const groupSteps: [Origin, RuleMap, string][] = [['position', rules.position.rules, group], ['department', rules.department.rules, group]];
  // The person's own setting still opens the other company's areas; the role's ticks there do not.
  const isClosedToRole = !!rules.narrowedTo && closedBySide('staff', rules.narrowedTo, area.group);
  // A power given one by one takes no category baseline.
  const roleSteps = isClosedToRole ? [] : area.ownGrant ? areaSteps : [...areaSteps, ...groupSteps];
  const userStep: [Origin, RuleMap, string] = ['user', rules.user.rules, area.key];
  for (const [origin, map, key] of [userStep, ...roleSteps]) {
    const level = levelIn(map, key);
    if (level) return { level, origin };
  }
  return { level: 'none', origin: 'none' };
}

/** The stored rules that apply to this person, their extra roles included, read in one query. Management and field
 *  accounts have none to read. */
export async function rulesFor(env: Env, who: Who): Promise<Rules> {
  if (who.kind !== 'staff') return noRules;
  const withRoles = await userRolesReady(env);
  const extraPositions = `SELECT position_id FROM user_roles WHERE user_id = ?`;
  const extraDepartments = `SELECT p.department_id FROM user_roles r JOIN positions p ON p.id = r.position_id WHERE r.user_id = ?`;
  // 'role' rows list the extra roles themselves: scope_id the position, area its department.
  const rows = await all<{ scope: string; scope_id: string; area: string; level: string }>(env, withRoles
    ? `SELECT scope, scope_id, area, level FROM access_rules
        WHERE (scope = 'user' AND scope_id = ?)
           OR (scope = 'position' AND (scope_id = ? OR scope_id IN (${extraPositions})))
           OR (scope = 'department' AND (scope_id = ? OR scope_id IN (${extraDepartments})))
       UNION ALL
       SELECT 'role', r.position_id, p.department_id, '' FROM user_roles r JOIN positions p ON p.id = r.position_id WHERE r.user_id = ?
       UNION ALL
       SELECT 'side', d.id, ${narrowedSideSql('u', 'd')}, '' FROM departments d JOIN users u ON u.id = ? WHERE d.id = ? OR d.id IN (${extraDepartments})`
    : `SELECT scope, scope_id, area, level FROM access_rules
        WHERE (scope = 'user' AND scope_id = ?) OR (scope = 'position' AND scope_id = ?) OR (scope = 'department' AND scope_id = ?)
       UNION ALL
       SELECT 'side', d.id, ${narrowedSideSql('u', 'd')}, '' FROM departments d JOIN users u ON u.id = ? WHERE d.id = ?`,
  ...(withRoles
    ? [who.userId, who.positionId, who.userId, who.departmentId, who.userId, who.userId, who.userId, who.departmentId, who.userId]
    : [who.userId, who.positionId, who.departmentId, who.userId, who.departmentId]));
  const user = new Map<string, Setting>();
  const byScope = { department: new Map<string, Map<string, Setting>>(), position: new Map<string, Map<string, Setting>>() };
  const roles: { positionId: string; departmentId: string }[] = [];
  const departmentSides = new Map<string, Side>();
  for (const r of rows) {
    if (r.scope === 'role') { roles.push({ positionId: r.scope_id, departmentId: r.area }); continue; }
    if (r.scope === 'side') { if (isSide(r.area)) departmentSides.set(r.scope_id, r.area); continue; }
    if (r.scope !== 'department' && r.scope !== 'position' && r.scope !== 'user') continue;
    // A category row holds a level; an area row a level or 'inherit', as in role_access.
    const { level } = r;
    if (!isSetting(level) || (GROUP_KEYS.has(r.area) ? !isLevel(level) : !BY_KEY.has(r.area))) continue;
    if (r.scope === 'user') { user.set(r.area, level); continue; }
    const scoped = byScope[r.scope];
    const map = scoped.get(r.scope_id) ?? new Map<string, Setting>();
    map.set(r.area, level);
    scoped.set(r.scope_id, map);
  }
  const roleRules = (departmentId: string | null, positionId: string | null): RoleRules => ({
    department: { rules: (departmentId && byScope.department.get(departmentId)) || new Map() },
    position: { rules: (positionId && byScope.position.get(positionId)) || new Map() },
    narrowedTo: departmentId ? departmentSides.get(departmentId) : undefined,
  });
  return {
    ...roleRules(who.departmentId, who.positionId),
    user: { rules: user },
    extra: roles.filter(r => r.positionId !== who.positionId).map(r => roleRules(r.departmentId, r.positionId)),
  };
}

/**
 * Endpoints that belong to a different area than their first path segment says, because a screen of that other
 * area is the one that calls them. Matched before the segment. area null: a read every desk role needs whatever
 * its levels (a picker's reference list); the handler's own checks still apply.
 */
export const ROUTE_AREAS: { method: string; path: RegExp; area: string | string[] | null; why: string }[] = [
  { method: 'GET', path: /^\/api\/units$/, area: null, why: 'The unit list feeds every unit picker (calendar, cleaning, maintenance, reservations, expenses).' },
  { method: 'GET', path: /^\/api\/banks$/, area: null, why: 'The bank list (Owners > Banks) feeds the bank pickers of the owner page, Add owner and other accounts, and names the bank on payouts and units.' },
  { method: 'GET', path: /^\/api\/housekeeping\/(cleaners|crew)$/, area: null, why: 'Names of the cleaners for the assign pickers on the dashboard and in reservations.' },
  { method: 'GET', path: /^\/api\/reservations\/calendar$/, area: 'calendar', why: 'The reservation calendar grid is the Calendar page.' },
  { method: 'GET', path: /^\/api\/integrations$/, area: 'calendar', why: 'The calendar shows which channels each unit is connected to.' },
  { method: 'POST', path: /^\/api\/integrations\/sync$/, area: 'calendar', why: 'The calendar\'s button that gets new reservations from the channels.' },
  { method: 'PATCH', path: /^\/api\/units\/[^/]+\/bank-account$/, area: 'owners', why: 'Choosing which of the owner\'s bank accounts a unit is paid to is owner payout work.' },
  { method: 'POST', path: /^\/api\/owners\/[^/]+\/notify$/, area: 'dashboard', why: 'The dashboard\'s exception action that tells an owner about a problem with their unit.' },
  { method: 'POST', path: /^\/api\/messages$/, area: 'reservations', why: 'Messaging a guest from a reservation or a guest record; the Messages inbox keeps its own area.' },
  { method: 'GET', path: /^\/api\/connect\/preview$/, area: 'reservations', why: 'Previewing a guest WhatsApp template (Houzs Connect) from a reservation or guest record; same area as messaging a guest, so Finance is held out the same way.' },
  { method: 'POST', path: /^\/api\/connect\/send$/, area: 'reservations', why: 'Sending a guest WhatsApp template (Houzs Connect) from a reservation or guest record; same area as POST /api/messages.' },
  { method: 'GET', path: /^\/api\/finance\/yearly-report$/, area: 'reports', why: 'The yearly unit report is a tab of Units > Unit report.' },
  { method: 'GET', path: /^\/api\/finance\/ygrr-report$/, area: 'reports', why: 'The YGRR report (Package D) is a tab of Units > Unit report.' },
  // Finance reads bookings but does not make or change them (owner, 11 Oct 2026); taking a guest's payment, recording
  // a channel payout and issuing a receipt are finance's own work, so those writes follow the Finance area.
  { method: 'POST', path: /^\/api\/reservations\/[^/]+\/payments$/, area: 'finance', why: 'Recording a guest payment on a reservation is money work.' },
  { method: 'DELETE', path: /^\/api\/reservations\/[^/]+\/payments\/[^/]+$/, area: 'finance', why: 'Removing a wrongly recorded guest payment is money work.' },
  { method: 'POST', path: /^\/api\/reservations\/[^/]+\/late-checkout\/paid$/, area: 'finance', why: 'Marking a late checkout paid records a guest payment.' },
  { method: 'POST', path: /^\/api\/reservations\/mark-paid-out$/, area: 'finance', why: 'Recording a channel payout is money work.' },
  { method: 'POST', path: /^\/api\/guest-documents$/, area: 'finance', why: 'Issuing a guest receipt or invoice is money work.' },
  { method: 'POST', path: /^\/api\/guest-documents\/[^/]+\/void$/, area: 'finance', why: 'Voiding a guest receipt or invoice is money work.' },
  { method: 'POST', path: /^\/api\/maintenance\/issues\/[^/]+\/approve$/, area: 'finance', why: 'Recording an owner\'s approval of a repair quote is a money decision.' },
  { method: 'GET', path: /^\/api\/system\/messages-not-sent$/, area: ['health', 'finance'], why: 'The bell tells Finance about messages that were not sent, and people with History read them too.' },
  { method: 'GET', path: /^\/api\/audit$/, area: null, why: 'The History panel on every record: the handler applies the area of the record asked for; the whole trail stays management and finance only.' },
  { method: 'GET', path: /^\/api\/contract-types$/, area: null, why: 'The contract type list that the Units, Owners and Contracts screens all show; changing it stays under Units.' },
  { method: 'GET', path: /^\/api\/(warehouses|suppliers|drivers|vehicles|threepl-companies)$/, area: null, why: 'Supply chain reference lists that every supply chain screen picks from.' },
  // One public holiday list for the whole company (migration 0202), kept from Pricing and from HR: the handlers let in
  // Pricing (Full to change) or Employees (edit to change), whichever the person has (functions/_lib/holidays.ts).
  ...(['GET', 'POST', 'PUT', 'DELETE'] as const).map(method => ({ method, path: /^\/api\/holidays(\/[^/]+)?$/, area: null, why: 'The public holiday list is shared by Pricing and HR; its handlers check either area.' })),
  { method: 'POST', path: /^\/api\/owner-close\/(lock|unlock)$/, area: null, why: 'Each category has its own lock power and unlocking has its own (lockIncome, lockDeductions, lockO2, unlockStep); the handlers check them.' },
  { method: '*', path: /^\/api\/reservations\/[^/]+\/unit-move$/, area: null, why: 'Moving a reservation\'s income to the unit its guest moved to is done on the Unit report by whoever may lock income (lockIncome); the handler checks it.' },
  { method: 'GET', path: /^\/api\/owner-close\/summary$/, area: null, why: 'The lock bars on the work pages: anyone with a lock power or Unlock a step, and finance and management; the handler checks.' },
  { method: 'POST', path: /^\/api\/statements\/(finalise|unlock-final)$/, area: null, why: 'Make final and Unlock final are powers given one by one (makeFinal, unlockFinal); the handlers check them.' },
  ...(['POST', 'PATCH', 'PUT', 'DELETE'] as const).map(method => ({ method, path: /^\/api\/maintenance\/task-types(\/.*)?$/, area: null,
    why: 'Changing the maintenance job list is a power given one by one (maintenanceJobList); the handlers check it.' })),
  { method: 'POST', path: /^\/api\/housekeeping\/guest-left$/, area: ['operations', 'cleaning'], why: 'Today and Cleaning both mark a guest as left.' },
  { method: 'PATCH', path: /^\/api\/reservations\/[^/]+\/details$/, area: ['reservations', 'operations', 'cleaning'],
    why: 'Today and Cleaning change the next guest\'s check-in time; staff notes and self check-in still need Reservations (the handler checks).' },
  { method: '*', path: /^\/api\/housekeeping\/(price-raise|unit-prices)$/, area: ['cleaning', 'maintenance'], why: 'The price list and its scheduled raises sit on Cleaning and Maintenance.' },
  { method: '*', path: /^\/api\/maintenance\/skus(\/[^/]+)?$/, area: ['cleaning', 'maintenance'], why: 'The service price list on Cleaning and Maintenance edits the repair SKUs.' },
  { method: '*', path: /^\/api\/operations\/(service-prices|job-money|job-invoices|job-profit)(\/.*)?$/, area: ['cleaning', 'maintenance'], why: 'Service prices and job money are shown on both Cleaning and Maintenance.' },
  { method: 'GET', path: /^\/api\/units\/scheduled-changes$/, area: 'scheduledChanges', why: 'The Scheduled changes page.' },
  { method: 'GET', path: /^\/api\/access-credentials(\/[^/]+)?$/, area: ['properties', 'passKeys'], why: 'The Pass key tab lists every unit\'s codes, and Full on it may reveal one.' },
  { method: '*', path: /^\/api\/lettings(\/[^/]+)?$/, area: ['properties', 'agentToLet'], why: 'Lettings show on a unit and on Agent to let.' },
  { method: '*', path: /^\/api\/properties(\/[^/]+)?$/, area: ['properties', 'unitSettings'], why: 'Buildings are added and changed from Units and from Unit settings.' },
  { method: 'GET', path: /^\/api\/(unit-layout-types|unit-bed-sizes)$/, area: ['properties', 'unitSettings'], why: 'The unit forms read the layout and bed size lists that Unit settings keeps.' },
  ...(['POST', 'PATCH', 'PUT', 'DELETE'] as const).map(method => ({ method, path: /^\/api\/(unit-layout-types|unit-bed-sizes|contract-types)(\/.*)?$/, area: 'unitSettings', why: 'Unit settings keeps the layout, bed size and contract type lists.' })),
  { method: 'GET', path: /^\/api\/finance\/deductions$/, area: 'deductions', why: 'The Deductions page under Units.' },
  { method: 'POST', path: /^\/api\/expenses$/, area: ['finance', 'deductions'], why: 'Adding a deduction records an expense; Finance records them too.' },
  { method: 'DELETE', path: /^\/api\/expenses\/[^/]+$/, area: ['finance', 'deductions'], why: 'Removing a deduction removes its expense; Finance removes them too.' },
];

export function routeAreas(method: string, path: string): Area[] | null {
  const route = ROUTE_AREAS.find(r => (r.method === '*' || r.method === method || (method === 'HEAD' && r.method === 'GET')) && r.path.test(path));
  if (!route) {
    const area = areaForPath(path);
    return area ? [area] : null;
  }
  if (route.area === null) return null;
  const areas = [route.area].flat().map(key => BY_KEY.get(key)).filter((area): area is Area => !!area);
  return areas.length > 0 ? areas : null;
}

const CACHE_MS = 10_000;
const rulesCache = new Map<string, { at: number; rules: Promise<Rules> }>();
const RULES_CACHE_MAX = 500;

/** Drops the cached rules, so a change to departments, positions or one person's overrides applies on the next
 *  request instead of after CACHE_MS. The handlers that write access_rules, users or departments call this. */
export function forgetRules(): void { rulesCache.clear(); }

/** `rulesFor`, remembered for CACHE_MS per person, so the session middleware, the
 *  handler's requireSession and every levelsFor in one request share a single read. */
function rulesCached(env: Env, who: Who): Promise<Rules> {
  const key = `${sideKey(env)}|${who.userId}|${who.departmentId}|${who.positionId}`;
  const hit = rulesCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rules;
  if (rulesCache.size >= RULES_CACHE_MAX) rulesCache.clear();
  const rules = rulesFor(env, who);
  rulesCache.set(key, { at: Date.now(), rules });
  // A failed read must not be remembered.
  rules.catch(() => { if (rulesCache.get(key)?.rules === rules) rulesCache.delete(key); });
  return rules;
}

/** Closed to the store reviewer (functions/_lib/review.ts), whatever their role, unless the reviewer has the review copy
 *  of the supply chain engine: Dream Crafter's side, which runs on it. Their menu follows (levelsFor), and review.ts
 *  refuses their addresses. */
const REVIEW_ENGINE_GROUPS = ['Supply chain', 'Service cases', 'Projects', 'Mail'];
const REVIEW_ENGINE_KEYS = ['ledger', 'renoClaimReview'];
export const reviewClosed = (a: Area, engine = false): boolean => !engine && (REVIEW_ENGINE_GROUPS.includes(a.group) || REVIEW_ENGINE_KEYS.includes(a.key));

export function areaForPath(path: string): Area | null {
  const seg = /^\/api\/([^/]+)/.exec(path)?.[1];
  return seg ? BY_API.get(seg) ?? null : null;
}

/** What the access checks need to know about the person asking: the session, or anything shaped like it. A cookie
 *  signed before the departments shipped has no department or kind; the role then stands in for the kind. */
export interface Actor { userId: string; role: string; side?: Side; departmentId?: string | null; positionId?: string | null; kind?: DepartmentKind | null }

/** The kind of the person's department. Owners are not staff and never have one. */
export function kindOf(a: Pick<Actor, 'role' | 'kind'>): DepartmentKind {
  if (a.kind) return a.kind;
  return a.role === 'management' ? 'management' : a.role === 'housekeeper' ? 'cleaning' : a.role === 'technician' ? 'maintenance' : 'staff';
}
/** Owners and Renovation staff (who have no department) never have a desk area. */
const hasNoDeskAreas = (role: string): boolean => role === 'owner' || role === 'renovator';
/** Whether the person's levels come from department, position and user rules: desk staff, not owners or field accounts. */
const isStaff = (a: Actor): boolean => !hasNoDeskAreas(a.role) && kindOf(a) === 'staff';
const whoOf = (a: Actor): Who => ({ userId: a.userId, departmentId: a.departmentId ?? null, positionId: a.positionId ?? null, kind: kindOf(a) });

export interface Access { area: Area | null; level: Level; chosen: boolean; role: string; staff: boolean }

/** The person's level for the area a request belongs to. Desk staff always get the level their rules resolve to
 *  (`chosen` is true), so the handlers' mayWork / maySee / mayRun follow it instead of their own role lists.
 *  Management is full and owners and field accounts none, with `chosen` false: the session middleware limits those
 *  to their apps' routes (FIELD_ALLOWED, OWNER_ALLOWED) and the handlers keep their lists. */
export async function accessFor(env: Env, who: Actor, path: string, method = 'GET'): Promise<Access> {
  const { role } = who;
  const kind = kindOf(who);
  const staff = isStaff(who);
  const areas = routeAreas(method, path);
  if (!areas) return { area: null, level: 'full', chosen: false, role, staff };
  if (!staff) {
    // Closed by the account's side: treated as a chosen No access, so the handlers' own role lists give way too.
    const openAreas = areas.filter(area => !offSide(kind, who.side ?? 'both', area));
    if (openAreas.length === 0) return { area: areas[0], level: 'none', chosen: true, role, staff };
    return { area: openAreas[0], level: kind === 'management' ? 'full' : 'none', chosen: false, role, staff };
  }
  // Desk staff: a role in a both-companies department gives only the person's own company (narrowedSideSql).
  const rules = await rulesCached(env, whoOf(who));
  const best = highestLevelOf(areas.map(area => ({ area, level: resolveFor(rules, whoOf(who), area).level })));
  return { area: best.area, level: best.level, chosen: true, role, staff };
}

export function highestLevelOf(candidates: { area: Area; level: Level }[]): { area: Area; level: Level } {
  return candidates.reduce((best, candidate) => (RANK[candidate.level] > RANK[best.level] ? candidate : best));
}

/** Whether the management-only actions in the request's area are open to this person. */
export function canManage(role: string, a: Access): boolean {
  if (!a.chosen || !a.area) return role === 'management';
  return a.level === 'full' || (!!a.area.managed && a.level !== 'none');
}

/** A refusal for the request, or null. For desk staff the level the Permissions screen shows is the level enforced:
 *  No access refuses reads and writes, View refuses writes. Management is always full; field and owner accounts are
 *  limited to their apps' routes by the session middleware. */
export function refusalFor(a: Access, method: string): string | null {
  if (!a.area || !a.staff) return null;
  const read = method === 'GET' || method === 'HEAD';
  if (read) return a.level === 'none' ? `Your access does not include ${a.area.label}.` : null;
  return RANK[a.level] < RANK.edit ? `Your access to ${a.area.label} is ${a.level === 'view' ? 'view only' : 'closed'}.` : null;
}

/** Every area's level for one person: what their menu and screens follow. */
export async function levelsFor(env: Env, who: Actor): Promise<Record<string, Level>> {
  const w = whoOf(who);
  const rules = isStaff(who) ? await rulesCached(env, w) : noRules;
  const levels: Record<string, Level> = Object.fromEntries(AREAS.map(a => [a.key,
    hasNoDeskAreas(who.role) || (env.REVIEW && reviewClosed(a, engineSet(env))) ? 'none' : resolveFor(rules, w, a).level]));
  // The AI Connector has no permission area: its menu entry's own key hides it from the store reviewer.
  return env.REVIEW ? { ...levels, aiConnector: 'none' } : levels;
}

/** One area's level for the person, for a handler whose action belongs to a different area than the request's path
 *  (a payment recorded from a reservation is Finance work). Side closing applies, as in levelsFor. */
export async function levelAt(env: Env, who: Actor, areaKey: string): Promise<Level> {
  return (await levelsFor(env, who))[areaKey] ?? 'none';
}
/** Whether the signed-in person's level in an area reaches at least `min`, read from `levels` that requireSession
 *  puts on the session. The synchronous form of mayIn, for the handlers that replaced a role list (management,
 *  finance, operations manager) with the level the Permissions screen shows. Management is full everywhere. */
export const can = (s: { levels?: Record<string, Level> }, areaKey: string, min: Level): boolean =>
  RANK[s.levels?.[areaKey] ?? 'none'] >= RANK[min];

export const mayReviewRenoClaims = (s: { role?: string; levels?: Record<string, Level> }): boolean =>
  s.role === 'management' || can(s, 'renoClaimReview', 'edit');

interface PersonRules { id: string; email: string; role: string; kind: DepartmentKind; rules: Rules }

/** Every active desk account (owners and field accounts left out) with the rules their levels come from. Read in two
 *  queries however many people; `ids` keeps only those. */
async function peopleRules(env: Env, only: { ids?: string[]; area?: Area } = {}): Promise<PersonRules[]> {
  const withRoles = await userRolesReady(env);
  const [people, rows, extraRoles] = await Promise.all([
    all<{ id: string; email: string; role: string; department_side: string | null; department_id: string | null; position_id: string | null; kind: string | null }>(env,
      `SELECT u.id, u.email, u.role, ${narrowedSideSql('u', 'd')} AS department_side, u.department_id, u.position_id, d.kind
         FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.is_active = 1 AND u.role <> 'owner'`),
    all<{ scope: string; scope_id: string; area: string; level: string }>(env,
      `SELECT scope, scope_id, area, level FROM access_rules${only.area ? ' WHERE area IN (?, ?)' : ''}`,
      ...(only.area ? [only.area.key, groupKey(only.area.group)] : [])),
    withRoles
      ? all<{ user_id: string; position_id: string; department_id: string; department_side: string | null }>(env,
        `SELECT r.user_id, r.position_id, p.department_id, ${narrowedSideSql('u', 'd')} AS department_side
           FROM user_roles r JOIN positions p ON p.id = r.position_id JOIN departments d ON d.id = p.department_id JOIN users u ON u.id = r.user_id`)
      : Promise.resolve([]),
  ]);
  const mapFor = (scope: string, id: string | null): Map<string, Setting> => {
    const m = new Map<string, Setting>();
    if (id) for (const r of rows) if (r.scope === scope && r.scope_id === id && isSetting(r.level)) m.set(r.area, r.level);
    return m;
  };
  const out: PersonRules[] = [];
  for (const p of people) {
    if (only.ids && !only.ids.includes(p.id)) continue;
    const kind = kindOf({ role: p.role, kind: isKind(p.kind) ? p.kind : null });
    if ((kind !== 'management' && kind !== 'staff') || hasNoDeskAreas(p.role)) continue;
    const extra = extraRoles.filter(r => r.user_id === p.id && r.position_id !== p.position_id)
      .map(r => ({ department: { rules: mapFor('department', r.department_id) }, position: { rules: mapFor('position', r.position_id) }, narrowedTo: isSide(r.department_side) ? r.department_side : undefined }));
    const rules: Rules = {
      department: { rules: mapFor('department', p.department_id) }, position: { rules: mapFor('position', p.position_id) },
      narrowedTo: isSide(p.department_side) ? p.department_side : undefined, user: { rules: mapFor('user', p.id) }, extra,
    };
    out.push({ id: p.id, email: p.email, role: p.role, kind, rules });
  }
  return out;
}

/** Every active desk account whose level in an area reaches `min`, side closing included: the people a notice for
 *  that area goes to ("people whose department or position grants it"). `byName` leaves out those who reach it only
 *  through the tick on the area's whole category. */
export async function peopleWithAccess(env: Env, areaKey: string, min: Level, byName = false): Promise<{ id: string; kind: DepartmentKind }[]> {
  const found = BY_KEY.get(areaKey);
  if (!found) return [];
  const area = byName ? { ...found, ownGrant: true } : found;
  return (await peopleRules(env, { area }))
    .filter(p => RANK[resolveFor(p.rules, { kind: p.kind }, area).level] >= RANK[min])
    .map(p => ({ id: p.id, kind: p.kind }));
}

/** Every area's level for each active desk account (levelsFor, for many people at once). */
export async function levelsOfPeople(env: Env, ids?: string[]): Promise<{ id: string; email: string; role: string; levels: Record<string, Level> }[]> {
  return (await peopleRules(env, { ids })).map(({ id, email, role, kind, rules }) => ({
    id, email, role, levels: Object.fromEntries(AREAS.map(a => [a.key, resolveFor(rules, { kind }, a).level])),
  }));
}

/** Whether the person's level in an area reaches at least `min`. */
export async function mayIn(env: Env, who: Actor, areaKey: string, min: Level): Promise<boolean> {
  return RANK[await levelAt(env, who, areaKey)] >= RANK[min];
}

/** The three questions the handlers ask, for rules that name roles themselves. Where management chose a
 *  level for the request's area (`picked`), the level answers; otherwise the handler's own list does. */
interface Asker { role: string; picked?: Level | null }
/** Day-to-day work: create and update. */
export const mayWork = (s: Asker, roles: string[]) => s.picked ? RANK[s.picked] >= RANK.edit : roles.includes(s.role);
/** Open and read. */
export const maySee = (s: Asker, roles: string[]) => s.picked ? s.picked !== 'none' : roles.includes(s.role);
/** A management-only action: Full only. */
export const mayRun = (s: Asker, roles: string[]) => s.picked ? s.picked === 'full' : roles.includes(s.role);
