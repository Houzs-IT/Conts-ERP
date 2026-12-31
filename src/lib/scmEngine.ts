/** The company ledger's screens in the engine (finance phase 1), in the Finance group of both sidebars at
 *  /finance/<slug> and /supply/finance/<slug>, under the Ledger permission area. */
export interface LedgerScreen { slug: string; label: string; enginePath: string }
export const LEDGER_SCREENS: readonly LedgerScreen[] = [
  { slug: 'payment-vouchers', label: 'Payment vouchers', enginePath: '/scm/payment-vouchers' },
  { slug: 'money-received', label: 'Money received', enginePath: '/scm/receipts' },
  { slug: 'bank-reconciliation', label: 'Bank reconciliation', enginePath: '/scm/bank-recon' },
  { slug: 'journal-entries', label: 'Journal entries', enginePath: '/scm/accounting?tab=je' },
  { slug: 'general-ledger', label: 'General ledger', enginePath: '/scm/accounting?tab=gl' },
  { slug: 'trial-balance', label: 'Trial balance', enginePath: '/scm/accounting?tab=tb' },
  // The department is picked on the page, which opens on the whole company (owner, 29 Dec 2026). Each had a menu entry
  // of its own before (PNL_MOVED).
  { slug: 'profit-and-loss', label: 'Profit and loss', enginePath: '/scm/pnl' },
  // The money that came in, less the money that went out (owner, 28 Dec 2026); its department is picked the same way.
  { slug: 'receipts-and-payments', label: 'Receipts and payments', enginePath: '/scm/receipts-and-payments' },
  { slug: 'balance-sheet', label: 'Balance sheet', enginePath: '/scm/accounting?tab=bs' },
  { slug: 'debtor-ageing', label: 'Debtor ageing', enginePath: '/scm/accounting?tab=ar' },
  { slug: 'creditor-ageing', label: 'Creditor ageing', enginePath: '/scm/accounting?tab=ap' },
  { slug: 'chart-of-accounts', label: 'Chart of accounts', enginePath: '/scm/chart-of-accounts' },
  { slug: 'item-group-accounts', label: 'Item group accounts', enginePath: '/scm/accounting?tab=groups' },
  // The day the books start and the fiscal year end (finance phase 1, PR 6).
  { slug: 'ledger-setup', label: 'Ledger setup', enginePath: '/scm/ledger-setup' },
  // Each bank's voucher letter: a voucher or a receipt on a bank without one is refused and sends finance here
  // (owner, 26 Dec 2026: the refusal named a page no menu had).
  { slug: 'bank-and-voucher-numbering', label: 'Bank and voucher numbering', enginePath: '/scm/settlement-setup' },
  // The letterhead and the customer payment details every invoice prints (chew, 21 Nov 2026: so finance keeps them itself).
  { slug: 'branding', label: 'Branding & payment details', enginePath: '/settings?tab=branding' },
  // Every other finance screen in the engine (chew, 2 Nov 2026: Payment requests could not be found; the menu lacked them).
  // Ported from Houzs on 21 Nov 2026: Finance's To do (its home), Payment listing and Unmatched payments.
  { slug: 'to-do', label: 'To do', enginePath: '/scm/finance' },
  { slug: 'payment-listing', label: 'Payment listing', enginePath: '/scm/payment-listing' },
  { slug: 'unmatched-payments', label: 'Unmatched payments', enginePath: '/scm/unmatched-payments' },
  { slug: 'payment-requests', label: 'Payment requests', enginePath: '/scm/payment-requests' },
  { slug: 'staff-banks', label: 'Staff bank details', enginePath: '/scm/staff-banks' },
  { slug: 'staff-emails', label: 'Staff emails', enginePath: '/scm/staff-emails' },
  { slug: 'limit-requests', label: 'Limit requests', enginePath: '/scm/limit-requests' },
  { slug: 'petty-cash', label: 'Petty cash', enginePath: '/scm/petty-cash' },
  { slug: 'ap-invoices', label: 'Supplier bills', enginePath: '/scm/ap-invoices' },
  { slug: 'supplier-ledger', label: 'Supplier ledger', enginePath: '/scm/party-ledger?kind=creditor' },
  { slug: 'deposit-invoices', label: 'Deposit invoices', enginePath: '/scm/deposit-invoices' },
  { slug: 'other-debtors', label: 'Other debtors', enginePath: '/scm/other-debtors' },
  { slug: 'credit-debit-notes', label: 'Credit / debit notes', enginePath: '/scm/credit-notes' },
  { slug: 'not-yet-billed', label: 'Delivered, not yet billed', enginePath: '/scm/unbilled-deliveries' },
  { slug: 'e-invoice', label: 'E-invoice', enginePath: '/scm/einvoice' },
  { slug: 'official-receipts', label: 'Official receipts', enginePath: '/scm/official-receipts' },
  { slug: 'debtors', label: 'Debtors', enginePath: '/scm/debtors' },
  { slug: 'customer-ledger', label: 'Customer ledger', enginePath: '/scm/party-ledger?kind=debtor' },
  { slug: 'outstanding', label: 'Outstanding', enginePath: '/scm/outstanding' },
  { slug: 'daily-bank', label: 'Daily bank', enginePath: '/scm/daily-bank' },
  { slug: 'merchant-recon', label: 'Merchant reconciliation', enginePath: '/scm/merchant-recon' },
  { slug: 'rental-unit-costs', label: 'Rental unit costs', enginePath: '/scm/rental-unit-costs' },
  { slug: 'department-spend', label: 'Spending by department', enginePath: '/scm/department-spend' },
  // What staff spent on maintenance in a month, receipt line by receipt line (chew, 4 Dec 2026).
  { slug: 'maintenance-spend', label: 'Maintenance spend', enginePath: '/scm/maintenance-spend' },
  { slug: 'renovation-projects', label: 'Renovation projects', enginePath: '/scm/reno-projects' },
  // Sales commission on renovation contracts (owner, 25 Nov 2026); management only.
  { slug: 'commission', label: 'Commission', enginePath: '/scm/commission' },
  // What the AI bill reader costs and how often it answers (TODO item 19, Houzs AI Usage).
  { slug: 'ai-usage', label: 'AI usage', enginePath: '/scm/ai-usage' },
];

function ledgerPaths(prefix: string): Record<string, string> {
  return Object.fromEntries(LEDGER_SCREENS.map(s => [`${prefix}/${s.slug}`, s.enginePath]));
}

/** Each Supply chain menu destination here (service cases and projects included) and the screen it opens
 *  in the supply chain engine (Houzs's screens, see engine/). Keep in step with the SUPPLY CHAIN group in
 *  navigation.ts. */
export const ENGINE_PATH: Record<string, string> = {
  '/service/cases': '/assr?view=cases',
  '/service/metrics': '/assr?view=metrics',
  '/service/maintenance': '/assr?view=settings',
  '/service/my-cases': '/my-cases',
  '/supply/my-commission': '/scm/my-commission',
  // The renovation project list and calendar (Beta's Home and Calendar until 3 Nov 2026) at the old Project list and
  // Schedule addresses, so old links open them. Project monitor's old links move to the Calendar (App.tsx).
  '/projects/list': '/renovation/projects',
  '/projects/calendar': '/renovation/calendar',
  '/projects/defects': '/renovation/defects',
  '/projects/handover-checklists': '/renovation/handover-checklists',
  '/projects/finances': '/projects?view=finances',
  '/projects/maintenance': '/projects?view=maintenance',
  '/sales/quotations': '/scm/renovation/quotations',
  '/sales/orders': '/scm/sales-orders',
  '/sales/packages': '/scm/renovation/packages',
  '/sales/amendments': '/scm/amendments',
  '/sales/delivery-orders': '/scm/delivery-orders',
  '/sales/invoices': '/scm/sales-invoices',
  '/sales/returns': '/scm/delivery-returns',
  '/consignment/order': '/scm/consignment-orders',
  '/sales/consignment-notes': '/scm/consignment-notes',
  '/consignment/return': '/scm/consignment-returns',
  '/procurement/consignment': '/scm/purchase-consignment-orders',
  '/consignment/purchase-receive': '/scm/purchase-consignment-receives',
  '/consignment/purchase-return': '/scm/purchase-consignment-returns',
  '/procurement/products': '/scm/products',
  '/procurement/suppliers': '/scm/suppliers',
  '/procurement/mrp': '/scm/mrp',
  '/procurement/hinlim-stock': '/scm/hinlim-stock',
  '/procurement/purchase-orders': '/scm/purchase-orders',
  '/production/production-orders': '/scm/production-orders',
  '/production/sku-composition': '/scm/sku-composition',
  '/production/draft-delivery': '/scm/draft-delivery',
  '/procurement/po-amendments': '/scm/po-amendments',
  '/procurement/cancellations': '/scm/cancel-requests',
  '/procurement/goods-received': '/scm/grns',
  '/procurement/purchase-invoices': '/scm/purchase-invoices',
  '/procurement/purchase-returns': '/scm/purchase-returns',
  '/transport/planning': '/scm/delivery-planning',
  '/transport/dp-orders': '/scm/dp-orders',
  '/transport/delivery-dates': '/scm/auto-schedule',
  '/transport/delivery-times': '/scm/trips',
  '/transport/last-mile': '/scm/fleet-day',
  '/procurement/loading-list': '/scm/loading-list',
  '/procurement/warehouses': '/scm/warehouses',
  '/procurement/racks': '/scm/warehouses/racks',
  '/procurement/stock': '/scm/inventory',
  '/procurement/adjustments': '/scm/stock-adjustments',
  '/procurement/stock-transfers': '/scm/stock-transfers',
  '/procurement/stock-takes': '/scm/stock-takes',
  '/accounting/credit-notes': '/scm/credit-notes',
  '/mail': '/mail-center',
  '/mail/mailboxes': '/team?tab=mail2',
  // Maintenance spend opens from Maintenance's Spend button too, the menu staying on Maintenance (chew, 4 Dec 2026:
  // put it on Maintenance). Before the ledger's addresses, so the screen opened from elsewhere sits under Finance.
  '/operations/maintenance/spend': '/scm/maintenance-spend',
  ...ledgerPaths('/finance'),
  ...ledgerPaths('/supply/finance'),
};

/** Of the engine addresses above, only the Rental Finance group's sit in the rental sidebar. */
const inRental = (menu: string) => menu.startsWith('/finance/');

/** The menu destination an engine address sits under (its screen or a record on it), longest match first;
 *  null when none does. On a tie (one engine screen with a menu address in both sidebars) the address open now
 *  wins, then the one on the same side as it, so the sidebar never jumps; otherwise the later entry. */
export function menuPathFor(enginePath: string, current?: string | null): string | null {
  let tied: string[] = [];
  let len = 0;
  for (const [menu, eng] of Object.entries(ENGINE_PATH)) {
    if (!enginePath.startsWith(eng) || eng.length < len) continue;
    const next = enginePath.charAt(eng.length);
    if (!(next === '' || (eng.includes('?') ? next === '&' : next === '/' || next === '?'))) continue;
    if (eng.length > len) { tied = []; len = eng.length; }
    tied.push(menu);
  }
  if (tied.length === 0) return null;
  if (current && tied.includes(current)) return current;
  const sameSide = current ? tied.filter(m => inRental(m) === inRental(current)) : [];
  /* A screen only the other side's sidebar holds (a purchase invoice opened from Finance → AP invoices) opens under
     the menu it was opened from: the sidebar stays where the user is (chew, 19 Nov 2026). */
  if (current && sameSide.length === 0) return current;
  return (sameSide.length ? sameSide : tied)[(sameSide.length ? sameSide : tied).length - 1];
}

const CLAIM_FOR_POS = /^\/supply\/my-claims\?(?:po|pro)=[0-9a-f-]{36}(,[0-9a-f-]{36}){0,49}$/;
/** The review of a supplier's revised quotation or invoice, from the banner on its purchase order (finance, 31 Dec 2026). */
const REVISION_REVIEW = /^\/supply\/my-claims\?review=[0-9a-f-]{36}$/;
/** A Property OS page the engine's frame may open with { type: 'conts:open', path } (engine conts/embed.ts
 *  openInPropertyOs): a maintenance job, by its id, from Maintenance spend's Job column (chew, 4 Dec 2026: the job
 *  opens from the list), or My claims on the POs ticked on the purchase order list (chew, 16 Dec 2026) or the production orders ticked on theirs. Anything else is
 *  null and nothing opens, so a page inside the frame cannot send someone elsewhere. */
export function openablePath(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  if (CLAIM_FOR_POS.test(path) || REVISION_REVIEW.test(path)) return path;
  const job = /^\/operations\/maintenance\?id=([A-Za-z0-9_-]{1,80})$/.exec(path);
  return job ? `/operations/maintenance?id=${job[1]}` : null;
}

/** Where /engine?path=<engine screen> goes (App.tsx ToEngineScreen): a link inside the engine's frame opened in a NEW TAB
 *  (finance, 14 Dec 2026: "when i tried to open the SO in new tab, it prompts me to this page", the sign-in page). The
 *  frame is signed in by this app for itself only, so the engine's frame sends a new tab here (engine conts/embed.ts), and
 *  this opens the screen under the menu item it sits under, signed in. null for anything that is not an engine screen. */
export function engineOpenAddress(path: unknown): string | null {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  const menu = menuPathFor(path);
  return menu ? engineAddress(menu, path) : null;
}

export type EngineScreen = { menu: string; enginePath: string };

const ADDRESS_SAFE_RECORD_PATH = /^(\/[A-Za-z0-9._-]+)+$/;

const isOwnEnginePath = (path: string): boolean => path.startsWith('/') && !path.startsWith('//');

function menuHolding(pathname: string): string | null {
  let holdingMenu: string | null = null;
  for (const menu of Object.keys(ENGINE_PATH)) {
    const holds = pathname === menu || pathname.startsWith(`${menu}/`);
    if (holds && (!holdingMenu || menu.length > holdingMenu.length)) holdingMenu = menu;
  }
  return holdingMenu;
}

export function engineScreenAt(pathname: string, search: string): EngineScreen | null {
  const menu = menuHolding(pathname);
  if (!menu) return null;
  const listPath = ENGINE_PATH[menu];
  if (pathname === menu) {
    const deepLink = new URLSearchParams(search).get('engine');
    return { menu, enginePath: deepLink && isOwnEnginePath(deepLink) ? deepLink : listPath };
  }
  const recordPath = pathname.slice(menu.length);
  if (listPath.includes('?') || !ADDRESS_SAFE_RECORD_PATH.test(recordPath)) return null;
  return { menu, enginePath: `${listPath}${recordPath}` };
}

function recordAddress(menu: string, enginePath: string): string | null {
  const listPath = ENGINE_PATH[menu];
  if (!listPath || listPath.includes('?') || !enginePath.startsWith(`${listPath}/`)) return null;
  const address = `${menu}${enginePath.slice(listPath.length)}`;
  const screen = engineScreenAt(address, '');
  return screen?.menu === menu && screen.enginePath === enginePath ? address : null;
}

export function engineAddress(menu: string, enginePath: string): string {
  if (ENGINE_PATH[menu] === enginePath) return menu;
  return recordAddress(menu, enginePath) ?? `${menu}?engine=${encodeURIComponent(enginePath)}`;
}

/** The addresses a department's Profit and loss had of its own, and the Cleaning P&L's before them, each with where it
 *  opens now: the one page, on that department (owner, 29 Dec 2026). Bookmarks and links sent before still work. */
export const PNL_MOVED: ReadonlyArray<readonly [from: string, to: string]> = ['/finance', '/supply/finance'].flatMap(side => [
  ...['rental', 'cleaning', 'maintenance', 'renovation', 'company'].map(view => [`profit-and-loss-${view}`, view]),
  ['cleaning-pnl', 'cleaning'],
].map(([slug, view]) => [`${side}/${slug}`, engineAddress(`${side}/profit-and-loss`, `/scm/pnl?view=${view}`)] as const));
