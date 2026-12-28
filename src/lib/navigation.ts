import type { UserRole, AccessLevel, SessionUser } from './types';
import { LEDGER_SCREENS } from './scmEngine';

/** `badge` names a live count from /api/nav/badges; shown only when above zero. */
export type BadgeKey = 'today' | 'cleaning' | 'maintenance' | 'inbox' | 'reviews' | 'statements' | 'approvals' | 'itSupport' | 'paymentRequests' | 'meetings' | 'aiApprovals';
/** The sidebar shows one workspace at a time. Rental (The Conts) is the daily work; supply chain (Dream Crafter) sits behind the switch. */
export type Workspace = 'rental' | 'supply';
/** `area` is the permission area (functions/_lib/access.ts AREAS) the screen belongs to. */
/** `icon`: drawn only in the phone menu, where each screen is its own row; the desktop shows its category's icon. */
/** A child's `full` works as the item's does; `phone: false` leaves it off the sub-tabs at phone width (its address still opens). */
/** `indent`: how far in a folding list draws it (Profit and loss's departments). `heading`: a label over the entries
 *  below it, not a screen of its own: it shows or hides them (foldedChildren), and is never the one marked current;
 *  `path` is the first of them, for whatever needs a screen to open. */
export interface NavChild { key: string; label: string; path: string; area?: string; badge?: BadgeKey; icon?: string; phoneOnly?: boolean; full?: boolean; phone?: boolean; indent?: 1 | 2; heading?: boolean }
/** `full`: the screen's data is for roles with Full on its area (the server refuses Edit), so it is shown only then.
 *  `fresh`: a newly added screen, marked New in the desktop menu.
 *  `tabs`: the children are one screen's sub-tabs (SubNav above the page), not a folding list: the menu shows the item
 *  once and opens its first child this person can open (owner, 12 Nov 2026: Units and Owners hold their screens as tabs). */
export interface NavItem {
  key: string; label: string; icon: string; path?: string; area?: string;
  badge?: BadgeKey; children?: NavChild[]; full?: boolean; fresh?: boolean; phone?: boolean; tabs?: boolean;
}
/** `phone: false`: left off the menu at phone width; its screens still open by address. */
export interface NavGroup { label: string; workspace: Workspace; items: NavItem[]; phone?: boolean }

/**
 * Information architecture (UI audit section 3, 8 Oct): seven short rental groups, about 26 entries, each
 * one screen. The supply chain moved behind the workspace switch at the top of the sidebar.
 * Merged duplicates keep their old addresses as redirects (App.tsx):
 *  - Finance > Revenue was the same page as Growth > Analytics: one "Performance" entry.
 *  - Owners moved from Finance to Properties; Inbox from Growth to Reservations, and back to Growth as Messages (2 Nov 2026).
 *  - The Fit-out register and Guest documents screens were retired (owner, 14 Oct 2026); guest invoices and receipts are issued from a reservation.
 *  - Service / Project maintenance are "Case settings" / "Project settings", so no two menu entries share a name.
 */
/** The Dream Crafter group that holds IT Support and Category access. It shares its label with the Rental System group,
 *  so anything keyed by group label must also use the workspace. */
const SUPPLY_SYSTEM = 'SYSTEM';
/** The Dream Crafter group at the top that holds My claims; it shares its label with the Rental Home group. */
const SUPPLY_HOME = 'HOME';
/** Finance is a few short groups in both sidebars (chew, 2 Nov 2026: one long Finance list was hard to read). */
const FINANCE_PREFIX = 'FINANCE';
const isFinanceGroup = (label: string): boolean => label === FINANCE_PREFIX || label.startsWith(`${FINANCE_PREFIX} · `);

export type SettingsSectionKey = 'company' | 'operations' | 'locale' | 'report' | 'agreement' | 'approvals' | 'services' | 'security';

/** The Settings page's categories, one screen each (/system/settings/<key>). The desktop menu nests them under
 *  Settings and the phone Settings tab lists them under these headers, so both name and order them the same. */
export const SETTINGS_SECTIONS: { key: SettingsSectionKey; group: string; label: string; icon: string; description: string }[] = [
  { key: 'company', group: 'ORGANISATION', label: 'Company details', icon: 'Building2', description: 'Printed on the letterhead of every owner statement, guest invoice and receipt.' },
  { key: 'operations', group: 'ORGANISATION', label: 'Check-in and checkout', icon: 'Clock', description: 'Standard times the cleaning board uses when a reservation has none of its own.' },
  { key: 'locale', group: 'OWNERS AND MONEY', label: 'Operator share', icon: 'Percent', description: 'The share owner statements take when a unit\'s contract does not set one.' },
  { key: 'report', group: 'OWNERS AND MONEY', label: 'Owner statements', icon: 'FileText', description: 'Wording on the Owner Income Report, and its monthly miscellaneous charge.' },
  { key: 'agreement', group: 'OWNERS AND MONEY', label: 'Agreement template', icon: 'FileSignature', description: 'The management agreement that Generate agreement fills in from the unit, owner and contract.' },
  // Not "Approvals": the Finance menu already has an Approvals entry (the queue itself).
  { key: 'approvals', group: 'OWNERS AND MONEY', label: 'Approval rules', icon: 'Stamp', description: 'Whether money going out waits for a second person to approve it.' },
  { key: 'services', group: 'OWNERS AND MONEY', label: 'Service prices', icon: 'Tag', description: 'Cleaning and maintenance items: what the owner is charged, what each costs us, and from when.' },
  { key: 'security', group: 'SECURITY', label: 'Sign-in and sessions', icon: 'Lock', description: 'How long people stay signed in, when accounts lock, and who needs two-step sign-in.' },
];

/** Icons for the company ledger's screens (scmEngine.ts LEDGER_SCREENS), by slug. */
const LEDGER_ICON: Record<string, string> = {
  'payment-vouchers': 'banknote', 'money-received': 'hand-coins', 'bank-reconciliation': 'landmark',
  'journal-entries': 'notebook-pen', 'general-ledger': 'book-open-text', 'trial-balance': 'scale',
  'profit-and-loss': 'chart-line', 'receipts-and-payments': 'arrow-left-right', 'balance-sheet': 'columns-2', 'debtor-ageing': 'user-round-check',
  'creditor-ageing': 'truck', 'chart-of-accounts': 'list-tree', 'item-group-accounts': 'boxes', 'ledger-setup': 'settings', 'bank-and-voucher-numbering': 'hash', 'staff-banks': 'landmark', 'staff-emails': 'mail',
  'payment-requests': 'file-input', 'limit-requests': 'gauge', 'petty-cash': 'piggy-bank', 'ap-invoices': 'file-text',
  'supplier-ledger': 'book-user', 'deposit-invoices': 'file-plus', 'other-debtors': 'users', 'credit-debit-notes': 'file-minus',
  'not-yet-billed': 'hourglass', 'e-invoice': 'badge-check', 'official-receipts': 'receipt-text', 'debtors': 'contact',
  'customer-ledger': 'book-user', 'outstanding': 'clock', 'daily-bank': 'calendar-days', 'merchant-recon': 'credit-card',
  'to-do': 'list-checks', 'branding': 'stamp', 'payment-listing': 'list-ordered', 'unmatched-payments': 'search-x',
  'rental-unit-costs': 'building-2', 'department-spend': 'chart-pie', 'maintenance-spend': 'wrench', 'renovation-projects': 'hammer', 'commission': 'percent', 'ai-usage': 'sparkles',
};

/** The Finance groups, in order, each by its screens: finance's own desk screens by key, the ledger's by slug
 *  (chew, 2 Nov 2026). A ledger screen is in one group at most.
 *  Reports holds reports only (owner, 21 Dec 2026). The records they are made from are Books, as in the engine's own
 *  menu; Maintenance spend, where finance charges the owners, is with the Rental bills; Commission, where people are
 *  paid, is with the staff screens, and AI usage is under System (NAV, below). */
const FINANCE_LAYOUT: Array<[part: string, entries: string[]]> = [
  ['To approve', ['to-do', 'desk:approvals', 'payment-requests', 'limit-requests', 'petty-cash']],
  ['Suppliers', ['ap-invoices', 'payment-vouchers', 'payment-listing', 'supplier-ledger', 'creditor-ageing']],
  ['Rental bills', ['desk:payables', 'desk:utilityBills', 'maintenance-spend']],
  ['Billing', ['deposit-invoices', 'other-debtors', 'credit-debit-notes', 'not-yet-billed', 'e-invoice']],
  ['Collections', ['money-received', 'official-receipts', 'debtors', 'customer-ledger', 'outstanding', 'debtor-ageing']],
  ['Bank', ['daily-bank', 'bank-reconciliation', 'merchant-recon', 'unmatched-payments', 'desk:airbnbRecon']],
  ['Books', ['journal-entries', 'general-ledger']],
  // 'pnl': the Profit and loss list (PNL_TREE).
  ['Reports', ['pnl', 'receipts-and-payments', 'balance-sheet', 'trial-balance', 'desk:unitPnl', 'rental-unit-costs', 'department-spend', 'renovation-projects']],
  ['Setup', ['chart-of-accounts', 'item-group-accounts', 'ledger-setup', 'bank-and-voucher-numbering', 'branding', 'staff-banks', 'staff-emails']],
];

/** A folding list's entries as they show, each with whether it is a heading's and that heading open (finance, 18 Dec
 *  2026: show and hide the Profit and loss list). A heading holds the entries after it drawn further in, up to the next
 *  one drawn no further in. It is open as the person last left it; until then, open while the page in view is one of
 *  its own. An entry under a closed heading is left out. */
export function foldedChildren(children: readonly NavChild[], openHeads: Readonly<Record<string, boolean>>, path: string): Array<NavChild & { open?: boolean }> {
  const holds = (i: number): NavChild[] => {
    const depth = children[i].indent ?? 0;
    const out: NavChild[] = [];
    for (let j = i + 1; j < children.length && (children[j].indent ?? 0) > depth; j += 1) out.push(children[j]);
    return out;
  };
  const out: Array<NavChild & { open?: boolean }> = [];
  let hiddenBelow: number | null = null;
  children.forEach((c, i) => {
    const depth = c.indent ?? 0;
    if (hiddenBelow !== null && depth > hiddenBelow) return;
    hiddenBelow = null;
    if (!c.heading) { out.push(c); return; }
    const open = openHeads[c.key] ?? holds(i).some(x => !x.heading && x.path === path);
    out.push({ ...c, open });
    if (!open) hiddenBelow = depth;
  });
  return out;
}

/** Profit and loss by department (finance, 18 Dec 2026): Overall; Airbnb, which is three departments (Rental, Cleaning,
 *  Maintenance); Renovation; Company, what no department carries (21 Dec 2026). Each entry is a ledger screen's slug and
 *  the words the menu gives it; a null slug is a heading that opens the entry under it. */
const PNL_TREE: Array<{ slug: string | null; label: string; indent?: 1 | 2; opens?: string }> = [
  { slug: null, label: 'Profit and loss', opens: 'profit-and-loss' },
  { slug: 'profit-and-loss', label: 'Overall', indent: 1 },
  { slug: null, label: 'Airbnb', indent: 1, opens: 'profit-and-loss-rental' },
  { slug: 'profit-and-loss-rental', label: 'Rental', indent: 2 },
  { slug: 'profit-and-loss-cleaning', label: 'Cleaning', indent: 2 },
  { slug: 'profit-and-loss-maintenance', label: 'Maintenance', indent: 2 },
  { slug: 'profit-and-loss-renovation', label: 'Renovation', indent: 1 },
  { slug: 'profit-and-loss-company', label: 'Company', indent: 1 },
];

/** A ledger screen's menu entry in one sidebar: /finance/<slug> in Rental, /supply/finance/<slug> in Dream Crafter. */
function ledgerItem(slug: string, prefix: '/finance' | '/supply/finance'): NavItem {
  const s = LEDGER_SCREENS.find(x => x.slug === slug)!;
  return {
    key: `ledger_${slug}${prefix === '/finance' ? '' : 'Supply'}`, label: s.label, icon: LEDGER_ICON[slug] ?? 'book-open', path: `${prefix}/${slug}`, area: 'ledger',
    // How many wait for finance to pay (chew, 19 Nov 2026), as the screen's "Waiting for payment" view counts them.
    ...(slug === 'payment-requests' ? { badge: 'paymentRequests' as BadgeKey } : {}),
    // Everyone's pay: shown only to Full on the Ledger (the engine itself admits management only).
    ...(slug === 'commission' ? { full: true } : {}),
  };
}

export function financeGroups(prefix: '/finance' | '/supply/finance', keySuffix: '' | 'Supply', workspace: Workspace): NavGroup[] {
  const desk: Record<string, NavItem> = {
    payables: { key: `payables${keySuffix}`, label: 'Accounts payable', icon: 'wallet', path: `${prefix}/payables`, area: 'finance' },
    // Staff could not find where utilities go (comment sheet, Oct 2026): the month's bills of every unit, on Accounts payable.
    utilityBills: { key: `utilityBills${keySuffix}`, label: 'Utility bills', icon: 'zap', path: `${prefix}/utility-bills`, area: 'finance' },
    // What each unit earned and spent, in two layers (chew, 28 Oct 2026: it belongs in Finance).
    unitPnl: { key: `unitPnl${keySuffix}`, label: 'Unit P&L', icon: 'chart-column', path: `${prefix}/unit-pnl`, area: 'finance' },
    approvals: { key: `approvals${keySuffix}`, label: 'Approvals', icon: 'stamp', path: `${prefix}/approvals`, area: 'finance', badge: 'approvals' },
    // Airbnb's payments matched to the bookings (chew, 10 Nov 2026): its own area, closed until management opens it.
    airbnbRecon: { key: `airbnbRecon${keySuffix}`, label: 'Airbnb reconciliation', icon: 'arrow-left-right', path: `${prefix}/airbnb-reconciliation`, area: 'airbnbRecon' },
  };
  const ledger = new Map(LEDGER_SCREENS.map(s => [s.slug, ledgerItem(s.slug, prefix)]));
  /* One FINANCE group (chew, 2 Nov 2026: one Finance category with its parts inside): each part opens to its screens. */
  return [{
    label: FINANCE_PREFIX, workspace, phone: false,
    items: FINANCE_LAYOUT.map(([part, entries]): NavItem => ({
      key: `finance_${part.toLowerCase().replace(/\s+/g, '_')}${keySuffix}`, label: part, icon: FINANCE_PART_ICON[part] ?? 'folder',
      // Rental's Airbnb reconciliation is a Unit report tab (chew, 13 Nov 2026), so its Finance menu leaves it out.
      children: entries.filter(e => !(workspace === 'rental' && e === 'desk:airbnbRecon')).flatMap((e): NavChild[] => {
        if (e === 'pnl') {
          return PNL_TREE.flatMap((t): NavChild[] => {
            const screen = ledger.get(t.slug ?? t.opens!);
            if (!screen) return [];
            const key = t.slug ? screen.key : `${screen.key}_heading_${t.label.toLowerCase()}`;
            return [{ key, label: t.label, path: screen.path!, area: screen.area, icon: screen.icon, ...(t.indent ? { indent: t.indent } : {}), ...(t.slug ? {} : { heading: true }) }];
          });
        }
        const i = e.startsWith('desk:') ? desk[e.slice(5)] : ledger.get(e);
        return i ? [{ key: i.key, label: i.label, path: i.path!, area: i.area, badge: i.badge, icon: i.icon, ...(i.full ? { full: true } : {}) }] : [];
      }),
    })),
  }];
}

/** The icon each Finance part shows in the desktop menu. */
const FINANCE_PART_ICON: Record<string, string> = {
  'To approve': 'stamp', Suppliers: 'truck', 'Rental bills': 'zap', Billing: 'file-text',
  Collections: 'hand-coins', Bank: 'landmark', Books: 'book-open-text', Reports: 'chart-line', Setup: 'settings',
};

/* Users and roles, Settings and System health sit in both sidebars at the same address, so opening one keeps the side
   the person is on (workspaceOf answers null for them). Integrations is The Conts' only, and Dream Crafter's Settings
   holds only My account: the other tabs set up the rental business (owner, 26 Nov 2026). */
const SYSTEM_ADMIN_ITEMS: NavItem[] = [
  { key: 'users', label: 'Users and roles', icon: 'shield-check', path: '/system/users', area: 'users' },
  { key: 'integrations', label: 'Integrations', icon: 'plug', path: '/system/integrations', area: 'integrations' },
  // My account and Notifications are every person's own, so they carry an area no role is ever denied.
  { key: 'settings', label: 'Settings', icon: 'settings', area: 'settings', tabs: true, children: [
    ...SETTINGS_SECTIONS.map(s => ({ key: `settings_${s.key}`, label: s.label, path: `/system/settings/${s.key}` })),
    { key: 'myAccount', label: 'My account', path: '/account', area: 'account' },
    { key: 'notifications', label: 'Notifications', path: '/notifications', area: 'account' },
  ] },
  { key: 'health', label: 'System health', icon: 'activity', path: '/system/health', area: 'health' },
];
const DREAM_CRAFTER_SYSTEM_ITEMS = SYSTEM_ADMIN_ITEMS
  .filter(item => item.key !== 'integrations')
  .map(item => (item.key === 'settings'
    ? { ...item, label: 'My account', icon: 'user-round', children: item.children?.filter(tab => tab.key === 'myAccount') }
    : item));

export const NAV: NavGroup[] = [
  { label: 'HOME', workspace: 'rental', items: [
    { key: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', path: '/', area: 'dashboard' },
    // Every desk role (finance, 29 Oct 2026): hand in receipts and ask finance to pay. At the top (chew, 2 Nov 2026: it
    // was hard to find under System). No permission area: the engine answers each person with their own only
    // (functions/api/claims/[[path]].ts).
    { key: 'myClaims', label: 'My claims', icon: 'receipt', path: '/my-claims' },
    // Portfolio and Performance sit in Home (the approved prototype, polish 1). Only the menu heading moved: their
    // permission areas keep the Reports group (functions/_lib/access.ts), so stored rules are unchanged.
    { key: 'portfolio', label: 'Portfolio', icon: 'layers', path: '/portfolio', area: 'portfolio' },
    { key: 'analytics', label: 'Performance', icon: 'trending-up', path: '/performance/analytics', area: 'performance', full: true },
    // The three unit reports are one Unit report under Units now (owner, 12 Nov 2026).
  ] },
  { label: 'RESERVATIONS', workspace: 'rental', items: [
    { key: 'calendar', label: 'Calendar', icon: 'calendar-days', path: '/reservations/calendar', area: 'calendar' },
    { key: 'bookings', label: 'Reservations', icon: 'book-open', path: '/reservations/bookings', area: 'reservations' },
    { key: 'guests', label: 'Guests', icon: 'users', path: '/reservations/guests', area: 'guests' },
    // Invoices and receipts issued to guests: guest invoicing, so it sits with reservations. Still money work, so
    // its permission area stays Finance (who can open it does not change).
  ] },
  // Three screens (owner, 10 Oct): Inspections is gone and "All tasks" is the History tab of Cleaning and
  // Maintenance; the old addresses redirect (App.tsx). Housekeeping is called Cleaning everywhere.
  { label: 'OPERATIONS', workspace: 'rental', items: [
    { key: 'today', label: 'Today', icon: 'clipboard-check', path: '/operations/today', area: 'operations', badge: 'today' },
    { key: 'cleaning', label: 'Cleaning', icon: 'sparkles', path: '/operations/cleaning', area: 'cleaning', badge: 'cleaning' },
    { key: 'maintenance', label: 'Maintenance', icon: 'wrench', path: '/operations/maintenance', area: 'maintenance', badge: 'maintenance' },
  ] },
  // Hookka's Employees page with its eleven tabs: working hours, attendance, labour cost, payroll, advances, penalties,
  // the employee record (owner, 26 Oct 2026; PLAN-hr-employees.md).
  { label: 'HR', workspace: 'rental', items: [
    { key: 'employees', label: 'Employees', icon: 'users', path: '/hr/employees', area: 'hr' },
    // What each salesperson is paid on the contracts they sold: management pays it here (owner, 21 Dec 2026).
    { ...ledgerItem('commission', '/finance'), phone: false },
  ] },
  /* Three entries, each one screen with its related screens as sub-tabs (owner, 12 Nov 2026). Every tab keeps its
     own address and permission area, so old links and bookmarks still open it. */
  { label: 'UNITS', workspace: 'rental', items: [
    // One Unit report: the month, the year and YGRR are views of the same report (owner, 12 Nov 2026). It replaced the
    // Overall unit report, Yearly unit report and YGRR report entries under Reports.
    { key: 'unitReport', label: 'Unit report', icon: 'file-spreadsheet', tabs: true, children: [
      { key: 'unitReportMonthly', label: 'Monthly', path: '/portfolio/owner-report', area: 'portfolio', full: true },
      // Airbnb's payments are confirmed here before the month's Revenue is locked, so it sits beside Monthly (chew,
      // 13 Nov 2026: take it out of Finance and put it under the Unit report). It keeps its address and permission area.
      { key: 'unitReportAirbnb', label: 'Airbnb reconciliation', path: '/finance/airbnb-reconciliation', area: 'airbnbRecon', phone: false },
      // The workbook's misc deductions sheet: additional deductions and O2 by month (owner, 4 Nov 2026). Its lock bar
      // locks Cleaning, Add. ded., Misc and O2, so it sits beside Airbnb reconciliation (chew, 10 Dec 2026: take it out
      // of Owners and put it there). It keeps its address and permission area.
      { key: 'deductions', label: 'Deductions', path: '/properties/deductions', area: 'deductions' },
      { key: 'yearlyReport', label: 'Yearly', path: '/reports/yearly', area: 'reports', phone: false },
      { key: 'ygrrReport', label: 'YGRR', path: '/reports/ygrr', area: 'reports', phone: false },
    ] },
    // Buildings, the unit record and access codes are one Units screen (owner, 8 Oct).
    { key: 'units', label: 'Units', icon: 'building-2', tabs: true, children: [
      { key: 'unitList', label: 'All units', path: '/properties/units', area: 'properties' },
      { key: 'passKeys', label: 'Pass key', path: '/properties/pass-keys', area: 'passKeys' },
      // Everything set to change on a later date, in one list (owner, 30 Oct 2026).
      { key: 'scheduledChanges', label: 'Scheduled changes', path: '/properties/scheduled-changes', area: 'scheduledChanges' },
      // Units we find a long-term tenant for, for the owner (staff sheet UNIT, 17 Oct 2026).
      { key: 'agentToLet', label: 'Agent to let', path: '/properties/agent-to-let', area: 'agentToLet' },
      // The lists the unit screens pick from: buildings, unit types, contract types (owner, 4 Nov 2026).
      { key: 'unitSettings', label: 'Unit settings', path: '/properties/settings', area: 'unitSettings' },
    ] },
    // Owner statements and owner payouts live on the owner (owner, 11 Oct 2026): each owner's page, and these tabs for a
    // whole month. Money is not worked on the phone, so those two stay off the phone's tabs (their links still open).
    { key: 'ownerList', label: 'Owners', icon: 'user-round', tabs: true, children: [
      { key: 'owners', label: 'Owners', path: '/owners', area: 'owners' },
      { key: 'ownerStatements', label: 'Owner statements', path: '/owners/statements', area: 'finance', badge: 'statements', phone: false },
      { key: 'ownerPayouts', label: 'Owner payouts', path: '/owners/payouts', area: 'finance', phone: false },
      { key: 'contracts', label: 'Contracts', path: '/owners/contracts', area: 'contracts' },
      // The bank list the owner payout pickers offer, kept by staff (chew, 2 Dec 2026). Money is not worked on the phone.
      { key: 'ownerBanks', label: 'Banks', path: '/owners/banks', area: 'owners', phone: false },
      // Owner B folded into Owners (owner, 12 Nov 2026): the company showcase and portal access. It keeps Owner B's
      // permission area (Performance), which is what sales staff open. View as owner is on the owner profile.
      { key: 'ownerPortal', label: 'Owner portal and showcase', path: '/owners/portal', area: 'performance' },
    ] },
  ] },
  // Finance's desk work. Not on the phone (owner, 11 Oct 2026: money is not needed on the phone).
  ...financeGroups('/finance', '', 'rental'),
  { label: 'GROWTH', workspace: 'rental', items: [
    { key: 'pricing', label: 'Pricing', icon: 'tag', path: '/performance/pricing', area: 'pricing', full: true },
    { key: 'reviews', label: 'Reviews', icon: 'star', path: '/performance/reviews', area: 'reviews', badge: 'reviews' },
    // Guest messages from Airbnb, Booking.com and WhatsApp, below Reviews (owner, 2 Nov 2026; migration 0200 moved the
    // permission area with it, so nobody's access changed).
    { key: 'inbox', label: 'Messages', icon: 'inbox', path: '/communication/inbox', area: 'comms', badge: 'inbox' },
    { key: 'automations', label: 'Automations', icon: 'workflow', path: '/communication/automations', area: 'automations', phone: false },
  ] },
  // The shared email inbox on theconts.com addresses (CONTS-0004): the engine's Mail Center, as in Houzs and Hookka.
  // Mailboxes (who reads which address) is for Full only, as the engine asks mail_center.manage for it.
  { label: 'MAIL', workspace: 'rental', items: [
    { key: 'mailCenter', label: 'Mail center', icon: 'mail', path: '/mail', area: 'mail' },
    { key: 'mailboxes', label: 'Mailboxes', icon: 'at-sign', path: '/mail/mailboxes', area: 'mail', full: true },
  ] },
  { label: 'SYSTEM', workspace: 'rental', items: [
    ...SYSTEM_ADMIN_ITEMS,
    // Every desk role: report a problem with the system to IT and follow it. No permission area, since a person
    // only ever reads their own requests (functions/_lib/itHub.ts). Its count comes from lib/itSupport.ts.
    { key: 'itSupport', label: 'IT Support', icon: 'life-buoy', path: '/system/it-support', badge: 'itSupport' },
    // Meeting rooms shared with Houzs and Hookka, kept in the IT Hub (functions/_lib/meetingsHub.ts). Every desk person
    // books, so no permission area; adding and changing rooms needs Manage meeting rooms (area meetingRooms). Its count comes
    // from lib/meetingsUnread.ts.
    { key: 'meetings', label: 'Meetings', icon: 'calendar-clock', path: '/system/meetings', badge: 'meetings' },
    // Claude / ChatGPT reading the ERP with the person's own login (owner, 25 Nov 2026). Every desk person: staff ask for
    // access here; management approves, sees every lookup and disconnects (functions/api/ai-connector checks who).
    { key: 'aiConnector', label: 'AI Connector', icon: 'bot', path: '/system/ai-connector', badge: 'aiApprovals' },
    { ...ledgerItem('ai-usage', '/finance'), phone: false },
  ] },

  // Supply chain workspace. Mirrors Houzs's hierarchy: section -> collapsible area -> page.
  // Service cases and Projects come from the supply chain engine only (ENGINE_ONLY below).
  /* My claims at the top of the supply chain sidebar too (chew, 2 Nov 2026). Like System and Finance it is there so the
     sidebar stays put: alone it does not open the supply chain workspace (navFor). */
  { label: SUPPLY_HOME, workspace: 'supply', items: [
    { key: 'myClaimsSupply', label: 'My claims', icon: 'receipt', path: '/supply/my-claims' },
    // Each salesperson's own commission (owner, 25 Nov 2026). Area myCommission is open to the Sales department only; the
    // engine answers each person with their own share; a scheme's sales manager also sees and sets that scheme.
    // vocab-ok: a salesperson's commission on renovation sales, not the channel's service fee
    { key: 'myCommission', label: 'My commission', icon: 'percent', path: '/supply/my-commission', area: 'myCommission' },
    // Everyone's, where management pays them (owner, 21 Dec 2026).
    { ...ledgerItem('commission', '/supply/finance'), phone: false },
  ] },
  { label: 'SERVICE CASES', workspace: 'supply', items: [
    { key: 'serviceCaseList', label: 'Service cases', icon: 'zap', path: '/service/cases', area: 'serviceCases' },
    { key: 'serviceMetrics', label: 'Quality metrics', icon: 'trending-up', path: '/service/metrics', area: 'serviceMetrics' },
    { key: 'serviceMaintenance', label: 'Case settings', icon: 'settings', path: '/service/maintenance', area: 'serviceSettings', full: true },
    { key: 'myCases', label: 'My cases', icon: 'inbox', path: '/service/my-cases', area: 'serviceMyCases' },
  ] },
  /* The engine's renovation screens are the Projects pages (owner, 3 Nov 2026): Beta's Home and Calendar replaced the
     old Project list and Schedule, keeping those addresses (scmEngine.ts), and the Beta group is gone. */
  { label: 'PROJECTS', workspace: 'supply', items: [
    { key: 'projectList', label: 'Projects', icon: 'folder-kanban', path: '/projects/list', area: 'projects' },
    { key: 'projectCalendar', label: 'Calendar', icon: 'calendar-days', path: '/projects/calendar', area: 'projects' },
    // Handover snag list (TODO item 17): every project's open defects, and the checklists a handover check starts from.
    { key: 'projectDefects', label: 'Defects', icon: 'clipboard-check', path: '/projects/defects', area: 'projectDefects' },
    { key: 'projectHandoverChecklists', label: 'Handover checklists', icon: 'list-checks', path: '/projects/handover-checklists', area: 'projectHandover' },
    { key: 'projectFinances', label: 'Finances', icon: 'wallet', path: '/projects/finances', area: 'projectFinances', full: true },
    { key: 'projectMaintenance', label: 'Project settings', icon: 'settings', path: '/projects/maintenance', area: 'projectSettings', full: true },
  ] },
  { label: 'SUPPLY CHAIN', workspace: 'supply', items: [
    { key: 'scSales', label: 'Sales order', icon: 'shopping-cart', area: 'scSales', children: [
      // Renovation quotations (revisions, package templates, convert to the contract SO): engine only.
      { key: 'renoQuotations', label: 'Quotations', icon: 'file-text', path: '/sales/quotations', area: 'scQuotations' },
      { key: 'salesOrders', label: 'Sales orders', icon: 'shopping-cart', path: '/sales/orders' },
      // The Packages module (owner, 20 Nov 2026): packages and kits for the renovation sales order: engine only.
      { key: 'renoPackages', label: 'Packages', icon: 'package', path: '/sales/packages', area: 'scPackages' },
      { key: 'salesOrderAmendment', label: 'Variation orders', icon: 'file-pen-line', path: '/sales/amendments', area: 'scVariationOrders' },
      { key: 'deliveryOrders', label: 'Delivery orders', icon: 'truck', path: '/sales/delivery-orders', area: 'scDeliveryOrders' },
      { key: 'salesInvoices', label: 'Sales invoices', icon: 'receipt', path: '/sales/invoices', area: 'scInvoices' },
      { key: 'salesReturns', label: 'Delivery returns', icon: 'undo-2', path: '/sales/returns', area: 'scDeliveryReturns' },
    ] },
    { key: 'scConsignment', label: 'Consignment', icon: 'handshake', area: 'scConsignment', children: [
      { key: 'consignmentOrder', label: 'Consignment order', path: '/consignment/order' },
      { key: 'consignmentNotes', label: 'Consignment note', path: '/sales/consignment-notes' },
      { key: 'consignmentReturn', label: 'Consignment return', path: '/consignment/return' },
      { key: 'purchaseConsignment', label: 'Purchase consignment order', path: '/procurement/consignment' },
      { key: 'purchaseConsignmentReceive', label: 'Purchase consignment receive', path: '/consignment/purchase-receive' },
      { key: 'purchaseConsignmentReturn', label: 'Purchase consignment return', path: '/consignment/purchase-return' },
    ] },
    { key: 'scProcurement', label: 'Procurement', icon: 'package', area: 'scProcurement', children: [
      { key: 'procurement', label: 'Products', icon: 'package', path: '/procurement/products', area: 'scProducts' },
      { key: 'suppliers', label: 'Suppliers', icon: 'factory', path: '/procurement/suppliers', area: 'scSuppliers' },
      { key: 'mrp', label: 'MRP · stock status', icon: 'chart-column', path: '/procurement/mrp' },
      { key: 'hinlimStock', label: 'Hinlim stock status', icon: 'boxes', path: '/procurement/hinlim-stock', area: 'scHinlimStock' },
      { key: 'purchaseOrders', label: 'Purchase orders', icon: 'clipboard-list', path: '/procurement/purchase-orders' },
      { key: 'poAmendments', label: 'PO amendments', icon: 'file-diff', path: '/procurement/po-amendments' },
      { key: 'cancellationRequests', label: 'Cancellation requests', icon: 'ban', path: '/procurement/cancellations' },
      { key: 'goodsReceived', label: 'Goods receipts', icon: 'package-check', path: '/procurement/goods-received', area: 'scGoodsReceipt' },
      { key: 'purchaseInvoices', label: 'Purchase invoices', icon: 'receipt-text', path: '/procurement/purchase-invoices', area: 'scInvoices' },
      { key: 'purchaseReturns', label: 'Purchase returns', icon: 'package-x', path: '/procurement/purchase-returns' },
    ] },
    { key: 'scProduction', label: 'Production', icon: 'factory', area: 'scProduction', children: [
      { key: 'productionOrders', label: 'Production orders', icon: 'clipboard-list', path: '/production/production-orders' },
      { key: 'skuComposition', label: 'SKU composition', icon: 'clipboard-list', path: '/production/sku-composition' },
      { key: 'draftDelivery', label: 'Draft delivery', icon: 'truck', path: '/production/draft-delivery', phoneOnly: true },
    ] },
    { key: 'scTransportPlan', label: 'Transportation', icon: 'truck', area: 'scTransportPlan', children: [
      { key: 'deliveryPlanning', label: 'Delivery planning', icon: 'route', path: '/transport/planning' },
      { key: 'dpOrders', label: 'DP orders', icon: 'list-checks', path: '/transport/dp-orders' },
      { key: 'deliveryDates', label: 'Delivery date arrangement', icon: 'calendar-range', path: '/transport/delivery-dates' },
      { key: 'deliveryTimes', label: 'Delivery time arrangement', icon: 'clock', path: '/transport/delivery-times' },
      { key: 'lastMile', label: 'Last mile delivery', icon: 'map-pin', path: '/transport/last-mile' },
    ] },
    { key: 'scWarehouse', label: 'Warehouse', icon: 'warehouse', area: 'scWarehouse', children: [
      { key: 'loadingList', label: 'Loading list', icon: 'container', path: '/procurement/loading-list' },
      { key: 'warehouses', label: 'Warehouses', icon: 'warehouse', path: '/procurement/warehouses' },
      { key: 'racksBins', label: 'Racks & bins', icon: 'archive', path: '/procurement/racks' },
      { key: 'stock', label: 'Stock', icon: 'boxes', path: '/procurement/stock' },
      { key: 'adjustments', label: 'Stock adjustments', icon: 'sliders-horizontal', path: '/procurement/adjustments', area: 'scStockAdjustments' },
      { key: 'stockTransfers', label: 'Stock transfers', icon: 'arrow-left-right', path: '/procurement/stock-transfers', area: 'scStockTransfers' },
      { key: 'stockTakes', label: 'Stock takes', icon: 'clipboard-check', path: '/procurement/stock-takes', area: 'scStockTakes' },
    ] },
    // Houzs keeps credit / debit notes under Finance > Money in; finance roles only.
  ] },
  // The same Finance as in Rental (finance phase 1): one set of company books for both sides, so the supply chain
  // sidebar stays put while finance works.
  ...financeGroups('/supply/finance', 'Supply', 'supply'),
  // The same IT Support screen as under System, at its own address so the supply chain sidebar stays put.
  // A Property OS screen, not an engine one: the engine must not call a Houzs address (CLAUDE.md).
  // Category access sets, per person, which product categories the renovation beta screens show (management only, so Full on Users and roles).
  { label: SUPPLY_SYSTEM, workspace: 'supply', items: [
    ...DREAM_CRAFTER_SYSTEM_ITEMS,
    { key: 'categoryAccess', label: 'Category access', icon: 'tags', path: '/system/category-access', area: 'users', full: true },
    { key: 'itSupportSupply', label: 'IT Support', icon: 'life-buoy', path: '/supply/it-support', area: 'itSupport', badge: 'itSupport' },
    { key: 'meetingsSupply', label: 'Meetings', icon: 'calendar-clock', path: '/supply/meetings' },
    { ...ledgerItem('ai-usage', '/supply/finance'), phone: false },
  ] },
];

/** Approvals are off unless Settings turns them on (owner, 11 Oct 2026); the page stays reachable by its address.
 *  Both Finance groups carry it (keys approvals and approvalsSupply), so it is matched by its badge. */
export const withoutOffItems = (groups: NavGroup[], approvalsOn: boolean) =>
  groups.map(g => ({ ...g, items: g.items
    .filter(it => it.badge !== 'approvals' || approvalsOn)
    .map(it => (it.children ? { ...it, children: it.children.filter(c => c.badge !== 'approvals' || approvalsOn) } : it))
    .filter(it => !it.children || it.children.length > 0) }));

export const WORKSPACE_LABEL: Record<Workspace, string> ={ rental: 'The Conts', supply: 'Dream Crafter' };

/** Destinations a role cannot reach are removed, never disabled — routes.json permissionRules.
 *  Entries are permission areas (or single menu keys). System health matches MASTER_ROLES in
 *  functions/api/system/health (management, finance, operations managers): keep the two in sync. */
const DENY: Partial<Record<UserRole, string[]>> = {
  // scInvoices matches MONEY_ONLY in functions/api/_middleware.ts.
  operations_staff: ['finance', 'reports', 'owners', 'users', 'integrations', 'settings', 'portfolio', 'health', 'scInvoices', 'ledger', 'mail'],
  housekeeper: ['*'],
  technician: ['*'],
  owner: ['*'],
};

/** Supply chain modules Conts does not use (owner, 11 Oct 2026): consignment, here and in the engine. Switched off,
 *  not deleted: off the menu for everyone, and their addresses open Home (App.tsx). */
const SWITCHED_OFF_AREAS = ['scConsignment'];
export function switchedOff(path: string): boolean {
  return NAV.some(g => g.items.some(it => SWITCHED_OFF_AREAS.includes(areaOfItem(it)) && (it.path === path || !!it.children?.some(c => c.path === path))));
}

/** Menu areas (and single menu keys) whose screens exist only in the supply chain engine: hidden where it is not set up. */
const ENGINE_ONLY_AREAS = ['serviceCases', 'projects', 'renoQuotations', 'renoPackages', 'ledger', 'mail'];
const FIXED_ROLES: UserRole[] = ['housekeeper', 'technician', 'renovator', 'owner'];

/** Areas (and menu keys) closed to a role: from its permission levels where the session carries them, else the built-in list. */
function denied(role: UserRole, access?: Record<string, AccessLevel>): string[] {
  if (!access || FIXED_ROLES.includes(role)) return DENY[role] ?? [];
  return Object.entries(access).filter(([, level]) => level === 'none').map(([area]) => area);
}

const areaOfItem = (it: NavItem) => it.area ?? it.key;
const areaOfChild = (it: NavItem, c: NavChild) => c.area ?? areaOfItem(it);

/** Whether a permission area is open to this person, by the same rule the menu uses. */
export function areaOpen(role: UserRole, area: string, access?: Record<string, AccessLevel>): boolean {
  const deny = denied(role, access);
  return !deny.includes('*') && !deny.includes(area);
}

/** The permission area a screen belongs to, or null for screens outside the chart. */
export function areaOfPath(path: string): string | null {
  for (const g of NAV) for (const it of g.items) {
    if (it.path === path) return areaOfItem(it);
    const child = it.children?.find(c => c.path === path);
    if (child) return areaOfChild(it, child);
  }
  return SUPPLY_OFF_MENU[path]?.[2] ?? RENTAL_OFF_MENU[path]?.area ?? null;
}

/** Whether a screen is closed to this person: No access on its area, or a Full-only screen below Full. */
export function screenClosed(path: string, access?: Record<string, AccessLevel>): boolean {
  if (!access) return false;
  const area = areaOfPath(path);
  if (!area) return false;
  if (access[area] === 'none') return true;
  const items = NAV.flatMap(g => g.items);
  const item = items.find(i => i.path === path) ?? items.flatMap(i => i.children ?? []).find(c => c.path === path);
  return !!item?.full && access[area] !== 'full';
}

export function navFor(role: UserRole, engine = false, access?: Record<string, AccessLevel>): NavGroup[] {
  const groups = navGroups(role, engine, access);
  // IT Support and Finance are in the supply chain sidebar only so it stays put; alone they must not open the
  // supply chain workspace to someone with no supply chain screens (Finance is then in Rental only).
  const shared = (g: NavGroup) => g.workspace === 'supply' && (g.label === SUPPLY_SYSTEM || g.label === SUPPLY_HOME || isFinanceGroup(g.label));
  const supplyWork = groups.some(g => g.workspace === 'supply' && !shared(g));
  return supplyWork ? groups : groups.filter(g => !shared(g));
}

function navGroups(role: UserRole, engine: boolean, access?: Record<string, AccessLevel>): NavGroup[] {
  const deny = [...denied(role, access), ...SWITCHED_OFF_AREAS, ...(engine ? [] : ENGINE_ONLY_AREAS)];
  if (deny.includes('*')) return [];
  const open = (key: string, area: string) => !deny.includes(key) && !deny.includes(area);
  const enough = (i: NavItem) => !i.full || !access || FIXED_ROLES.includes(role) || access[areaOfItem(i)] === 'full';
  const enoughChild = (i: NavItem, c: NavChild) => !c.full || !access || FIXED_ROLES.includes(role) || access[areaOfChild(i, c)] === 'full';
  // A parent closed to this role still shows the children with an open area of their own (Sales invoices under
  // Sales order); a child without its own area follows its parent.
  return NAV
    .map(g => ({ ...g, items: g.items
      .filter(i => (i.children || open(i.key, areaOfItem(i))) && enough(i))
      .map(i => i.children ? { ...i, children: i.children.filter(c => open(c.key, areaOfChild(i, c)) && (!!c.area || open(i.key, areaOfItem(i))) && enoughChild(i, c)) } : i)
      .filter(i => !i.children || i.children.length > 0) }))
    .filter(g => g.items.length > 0);
}

/** Supply chain screens the owner took out of the sidebar (25 Sep 2026) that are still reachable by address.
 *  They keep the supply chain sidebar and a proper breadcrumb instead of flipping to Rental under "Home". */
const SUPPLY_OFF_MENU: Record<string, [group: string, label: string, area: string]> = {
  '/sales/customers': ['Sales order', 'Customers', 'scSales'],
  '/sales/unbilled': ['Sales order', 'Unbilled deliveries', 'scInvoices'],
  '/procurement/categories': ['Procurement', 'Categories', 'scProcurement'],
  '/procurement/product-models': ['Procurement', 'Product models', 'scProcurement'],
  '/furniture/fabrics': ['Procurement', 'Fabric library', 'scProcurement'],
  '/transport/drivers': ['Transportation', 'Drivers', 'scTransportPlan'],
  '/transport/driver-leave': ['Transportation', 'Driver leave', 'scTransportPlan'],
  '/transport/vehicles': ['Transportation', 'Vehicles', 'scTransportPlan'],
  '/transport/fleet-health': ['Transportation', 'Fleet health', 'scTransportPlan'],
  '/transport/coverage': ['Transportation', 'Coverage & fleet', 'scTransportPlan'],
  '/transport/3pl': ['Transportation', '3PL companies', 'scTransportPlan'],
  '/transport/zones': ['Transportation', 'Delivery zones', 'scTransportPlan'],
  '/transport/residence-rules': ['Transportation', 'Residence rules', 'scTransportPlan'],
  '/transport/rate-cards': ['Transportation', 'Carriers & rates', 'scTransportPlan'],
  // The server keeps this money screen to finance roles (MONEY_ONLY in functions/api/_middleware.ts). The old
  // Payment vouchers and Payables & receivables pages moved to Finance (finance phase 1; App.tsx).
  '/accounting/credit-notes': ['Accounting', 'Credit / debit notes', 'scInvoices'],
};

/** dreamcrafter.my or an address under it (erp.dreamcrafter.my, CONTS-0082): the app opens on Dream Crafter's side.
 *  Keep in step with isDreamCrafterHost in functions/_lib/door.ts. */
export const isDreamCrafterHost = (host: string): boolean => /(^|\.)dreamcrafter\.my$/i.test(host);

/** Which workspace an address belongs to; addresses outside the menu (records, profile) stay where they are. */
export function workspaceOf(path: string): Workspace | null {
  if (SUPPLY_OFF_MENU[path]) return 'supply';
  const sides = new Set<Workspace>();
  for (const g of NAV) for (const it of g.items) {
    if (it.path && (path === it.path || (it.path !== '/' && path.startsWith(it.path + '/')))) sides.add(g.workspace);
    if (it.children?.some(c => c.path === path || (it.tabs && path.startsWith(c.path + '/')))) sides.add(g.workspace);
  }
  const [only] = sides;
  return sides.size === 1 ? only : null;
}

/** The sub-tabs to draw above a page: its menu item's tabs this person can open (the menu's own rule), when there are
 *  at least two. `groups` is the person's menu (navFor). A record under a tab (/properties/units/C-37-13A) keeps
 *  its tab selected. On a phone, tabs marked `phone: false` are left out unless they are the one open. */
export function subTabsFor(groups: NavGroup[], path: string, phone = false): { item: NavItem; tabs: NavChild[]; current: string | null } | null {
  for (const g of groups) for (const it of g.items) {
    if (!it.tabs || !it.children) continue;
    const hit = it.children.find(c => c.path === path) ?? it.children.filter(c => path.startsWith(c.path + '/')).sort((a, b) => b.path.length - a.path.length)[0];
    if (!hit) continue;
    const tabs = it.children.filter(c => !phone || c.phone !== false || c.key === hit.key);
    return tabs.length >= 2 ? { item: it, tabs, current: hit.key } : null;
  }
  return null;
}

/** Where a menu entry opens: its own address, or its first sub-tab or child this person can open. */
export const entryPath = (it: NavItem): string | undefined => it.path ?? it.children?.[0]?.path;

/** role → landing path. The server returns this as `home`; kept here for the client guard. */
export const HOME: Record<UserRole, string> = {
  management: '/', operations_staff: '/operations/today', housekeeper: '/portal/today',
  technician: '/portal/today', renovator: '/portal/today', owner: '/owner',
};

/** Landing path from the role, side and department. Keep in step with homeFor in functions/_lib/door.ts: the Finance
 *  department opens the owner statements, and an office account on Dream Crafter only starts on the sales orders. */
export const homeFor = (who: Pick<SessionUser, 'role' | 'side' | 'department'>): string => {
  // A cookie signed before the office roles were retired can still carry one: it lands like an office account.
  const home: string | undefined = HOME[who.role];
  if (home && who.role !== 'operations_staff') return home;
  if (who.department?.trim().toLowerCase() === 'finance') return '/owners?view=statements';
  return who.side === 'dream_crafter' ? '/sales/orders' : HOME.operations_staff;
};

/** Where "/" goes when the dashboard is closed to this person: their own landing screen if open, else the first menu
 *  screen they can open, else My account. */
export function firstOpenPath(who: Pick<SessionUser, 'role' | 'side' | 'department' | 'access'>, engine: boolean): string {
  const open = (path: string) => !screenClosed(path, who.access) && !switchedOff(path);
  const home = homeFor(who);
  if (home !== '/' && open(home.split('?')[0])) return home;
  for (const group of navFor(who.role, engine, who.access)) {
    for (const item of group.items) {
      const found = (item.children ?? [item]).map(entry => entry.path).find(path => !!path && path !== '/' && open(path));
      if (found) return found;
    }
  }
  return '/account';
}

/** Pages below a menu entry, for the third breadcrumb ("Units / Owners / Owner statement"). */
const SUB_PAGES: [RegExp, string][] = [
  [/^\/owners\/statements\/[^/]+$/, 'Owner statement'],
  [/^\/owners\/[^/]+\/portal$/, 'View as owner'],
  [/^\/owners\/(?!contracts$|statements$|payouts$|close$|portal$)[^/]+$/, 'Owner profile'],
  [/^\/properties\/units\/new$/, 'Add unit'],
  [/^\/properties\/units\/[^/]+$/, 'Unit'],
  [/^\/system\/integrations\/hostplatform$/, 'HostPlatform import'],
];

/** A menu group's name in a sentence ("Operations"); an acronym stays as it is ("HR", not "Hr"). */
export const groupName = (label: string): string => label === 'HR' ? label : label.charAt(0) + label.slice(1).toLowerCase();

/** Rental screens reached from another screen rather than the menu: their breadcrumb, instead of "Home", and the
 *  permission area that decides who opens them (areaOfPath), when it is not the menu entry's. */
const RENTAL_OFF_MENU: Record<string, { group: string; item: string; page?: string; area?: string }> = {
  // Maintenance spend, from Maintenance's Spend button (chew, 4 Dec 2026): the engine's ledger screen (scmEngine.ts
  // ENGINE_PATH), so Ledger decides who opens it, as under Finance > Rental bills.
  '/operations/maintenance/spend': { group: 'Operations', item: 'Maintenance', page: 'Spend', area: 'ledger' },
};

/** Breadcrumbs: group, menu entry and, on a record or sub-page, the page itself. */
export function findNav(path: string): { group: string; item: string; label: string; page?: string } | null {
  for (const g of NAV) for (const it of g.items) {
    if (it.path === path) return { group: groupName(g.label), item: it.label, label: it.label };
    // A sub-tab reads "Units / Owners / Contracts"; a folding child "Sales order / Sales orders".
    for (const c of it.children ?? []) if (c.path === path) return it.tabs ? { group: groupName(g.label), item: it.label, label: c.label } : { group: it.label, item: it.label, label: c.label };
  }
  const off = SUPPLY_OFF_MENU[path];
  if (off) return { group: off[0], item: off[1], label: off[1] };
  const rental = RENTAL_OFF_MENU[path];
  if (rental) return { group: rental.group, item: rental.item, label: rental.item, ...(rental.page ? { page: rental.page } : {}) };
  const sub = SUB_PAGES.find(([re]) => re.test(path));
  const parent = path.replace(/\/[^/]+$/, '');
  if (parent && parent !== path) {
    const up = findNav(parent);
    if (up) return { ...up, page: sub?.[1] };
  }
  return null;
}
