// node --test src/lib/access.test.mjs. The department / position / user rule in functions/_lib/access.ts
// (resolveFor, PLAN.md "How a person's level in an area is worked out").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { AREAS, resolveFor, routeAreas, highestLevelOf, closedBySide } = await import('../../functions/_lib/access.ts');

const area = key => AREAS.find(a => a.key === key);
const rules = ({ user = {}, position = {}, department = {} } = {}) => ({
  user: { rules: new Map(Object.entries(user)) },
  position: { rules: new Map(Object.entries(position)) },
  department: { rules: new Map(Object.entries(department)) },
});
const staff = { kind: 'staff' };
const at = (r, key) => resolveFor(r, staff, area(key));

test('precedence: user, position area, department area, position category, department category, none', () => {
  const all = rules({
    user: { scSales: 'view' },
    position: { scSales: 'edit', 'group:Supply chain': 'full' },
    department: { scSales: 'full', 'group:Supply chain': 'none' },
  });
  assert.deepEqual(at(all, 'scSales'), { level: 'view', origin: 'user' });
  all.user.rules.delete("scSales");
  assert.deepEqual(at(all, 'scSales'), { level: 'edit', origin: 'position' });
  all.position.rules.delete('scSales');
  assert.deepEqual(at(all, 'scSales'), { level: 'full', origin: 'department' });
  all.department.rules.delete('scSales');
  assert.deepEqual(at(all, 'scSales'), { level: 'full', origin: 'position' });
  all.position.rules.delete('group:Supply chain');
  assert.deepEqual(at(all, 'scSales'), { level: 'none', origin: 'department' });
  all.department.rules.delete('group:Supply chain');
  assert.deepEqual(at(all, 'scSales'), { level: 'none', origin: 'none' });
});

test('the lock and unlock powers are given one by one: no category baseline opens them (owner statement close part 2b)', () => {
  // The powers sit under Units, beside the page (migration 0307).
  const r = rules({ department: { 'group:Units': 'edit' } });
  for (const key of ['lockIncome', 'lockDeductions', 'lockO2', 'unlockStep']) {
    assert.equal(area(key).ownGrant, true, key);
    assert.deepEqual(at(r, key), { level: 'none', origin: 'none' }, key);
  }
  assert.deepEqual(at(rules({ position: { 'group:Units': 'full' } }), 'lockIncome'), { level: 'none', origin: 'none' });
  // The other Units areas still follow the baseline.
  assert.deepEqual(at(r, 'owners'), { level: 'edit', origin: 'department' });
  // Set on its own, for a person, a position or a department, a power is given.
  assert.deepEqual(at(rules({ department: { 'group:Units': 'edit' }, position: { lockIncome: 'edit' } }), 'lockIncome'), { level: 'edit', origin: 'position' });
  assert.deepEqual(at(rules({ user: { unlockStep: 'edit' } }), 'unlockStep'), { level: 'edit', origin: 'user' });
  assert.deepEqual(at(rules({ department: { lockO2: 'edit' } }), 'lockO2'), { level: 'edit', origin: 'department' });
});

test('Pass key is given one by one: a Units baseline does not open it', () => {
  assert.equal(area('passKeys').ownGrant, true);
  assert.deepEqual(at(rules({ department: { 'group:Units': 'full' } }), 'passKeys'), { level: 'none', origin: 'none' });
  assert.deepEqual(at(rules({ department: { 'group:Units': 'full' }, position: { passKeys: 'view' } }), 'passKeys'), { level: 'view', origin: 'position' });
});

test('a one-tick power is given one by one, and its tick is View or Edit', () => {
  const ticked = AREAS.filter(a => a.tickAt);
  assert.ok(ticked.length > 0);
  for (const area of ticked) {
    assert.equal(area.ownGrant, true, area.key);
    assert.ok(['view', 'edit'].includes(area.tickAt), area.key);
  }
});

test('Maintenance job list is given one by one: Full on Operations does not open it (chew, 9 Dec 2026: management only)', () => {
  assert.equal(area('maintenanceJobList').ownGrant, true);
  assert.equal(area('maintenanceJobList').group, 'Operations');
  assert.deepEqual(at(rules({ department: { 'group:Operations': 'full' }, position: { 'group:Operations': 'full', maintenance: 'full' } }), 'maintenanceJobList'), { level: 'none', origin: 'none' });
  assert.deepEqual(at(rules({ department: { 'group:Operations': 'view' }, user: { maintenanceJobList: 'edit' } }), 'maintenanceJobList'), { level: 'edit', origin: 'user' });
});

test('Contractor jobs: price and who pays is given one by one: Full on Maintenance or Finance does not open it (chew, 10 Dec 2026: management only)', () => {
  assert.equal(area('maintenanceOutsource').ownGrant, true);
  assert.equal(area('maintenanceOutsource').group, 'Operations');
  assert.deepEqual(at(rules({ department: { 'group:Operations': 'full', 'group:Finance': 'full' }, position: { maintenance: 'full', finance: 'full' } }), 'maintenanceOutsource'), { level: 'none', origin: 'none' });
  assert.deepEqual(at(rules({ department: { 'group:Operations': 'view' }, user: { maintenanceOutsource: 'edit' } }), 'maintenanceOutsource'), { level: 'edit', origin: 'user' });
});

test('Cleaner pay, outside billing and Set cleaning prices are given one by one: Full on Cleaning opens none of them', () => {
  for (const key of ['cleaningPay', 'cleaningBilling', 'cleaningPrices']) {
    assert.equal(area(key).ownGrant, true);
    assert.equal(area(key).group, 'Operations');
    assert.deepEqual(at(rules({ department: { 'group:Operations': 'full' }, position: { cleaning: 'full' } }), key), { level: 'none', origin: 'none' });
    assert.deepEqual(at(rules({ department: { cleaning: 'view' }, position: { [key]: 'edit' } }), key), { level: 'edit', origin: 'position' });
  }
});

test('the cleaning power checks: pay and billing open at View, billing writes and prices at Edit, the shared price list also at Full on Maintenance', async () => {
  const powers = await import('../../functions/_lib/cleaningPowers.ts');
  const asker = levels => ({ levels });
  assert.equal(powers.maySeeCleanerPay(asker({ cleaning: 'full' })), false);
  assert.equal(powers.maySeeCleanerPay(asker({ cleaningPay: 'view' })), true);
  assert.equal(powers.maySeeCleaningBilling(asker({ cleaningBilling: 'view' })), true);
  assert.equal(powers.mayBillCleaning(asker({ cleaningBilling: 'view' })), false);
  assert.equal(powers.mayBillCleaning(asker({ cleaningBilling: 'edit' })), true);
  assert.equal(powers.maySetCleaningPrices(asker({ cleaning: 'full', maintenance: 'full' })), false);
  assert.equal(powers.maySetServicePrices(asker({ maintenance: 'full' })), true);
  assert.equal(powers.maySetServicePrices(asker({ maintenance: 'edit' })), false);
  assert.equal(powers.maySetServicePrices(asker({ cleaningPrices: 'edit' })), true);
});

test('an area set at the department beats the position category baseline (Sales example)', () => {
  const r = rules({
    department: { 'group:Supply chain': 'view', scInvoices: 'none' },
    position: { 'group:Supply chain': 'edit' },
  });
  assert.deepEqual(at(r, 'scSales'), { level: 'edit', origin: 'position' });
  assert.deepEqual(at(r, 'scInvoices'), { level: 'none', origin: 'department' });
});

test('inherit counts as not set', () => {
  const r = rules({ user: { scSales: 'inherit' }, position: { scSales: 'inherit' }, department: { 'group:Supply chain': 'view' } });
  assert.deepEqual(at(r, 'scSales'), { level: 'view', origin: 'department' });
});

test('a person with no position falls to the department', () => {
  const r = rules({ department: { 'group:Operations': 'edit', reservations: 'view' } });
  assert.deepEqual(at(r, 'reservations'), { level: 'view', origin: 'department' });
  assert.deepEqual(at(r, 'operations'), { level: 'edit', origin: 'department' });
  assert.deepEqual(at(r, 'dashboard'), { level: 'none', origin: 'none' });
});

test('management is Full everywhere and nothing changes it', () => {
  const r = rules({ user: { finance: 'none' }, department: { 'group:Finance': 'none' } });
  for (const a of AREAS) assert.deepEqual(resolveFor(r, { kind: 'management' }, a), { level: 'full', origin: 'fixed' });
});

test('cleaning and maintenance have no desk areas, whatever is stored', () => {
  const r = rules({ user: { dashboard: 'full' }, department: { 'group:Home': 'full' } });
  for (const kind of ['cleaning', 'maintenance']) {
    for (const a of AREAS) assert.deepEqual(resolveFor(r, { kind }, a), { level: 'none', origin: 'none' });
  }
});

// The levels the rules migrations-pg/0145 seeds give, written out per area (they match the category chart the app had
// before departments: Operations staff, Operations manager and Finance admin columns). HR came later (migration 0165)
// and nobody is seeded into it: pay and bank details stay hidden until management grants HR. My commission (migration
// 0376) is open only to the Sales department, so none of these.
const seeded = {
  operations_staff: { myCommission: 'none', dashboard: 'none', portfolio: 'none', calendar: 'edit', reservations: 'edit', guests: 'edit', operations: 'edit', cleaning: 'edit', cleaningPay: 'none', cleaningBilling: 'none', cleaningPrices: 'none', maintenance: 'edit', properties: 'edit', scheduledChanges: 'edit', agentToLet: 'edit', unitSettings: 'edit', hr: 'none', serviceCases: 'edit', serviceMetrics: 'edit', serviceSettings: 'edit', serviceMyCases: 'edit', projects: 'edit', projectDefects: 'edit', projectHandover: 'edit', projectFinances: 'edit', projectSettings: 'edit', scSales: 'edit', scQuotations: 'edit', scPackages: 'edit', scVariationOrders: 'edit', scDeliveryOrders: 'edit', scDeliveryReturns: 'edit', soPickSalesperson: 'none', soSeeAllOrders: 'none', renoTerms: 'none', renoTermsSigned: 'none', renoBillOwn: 'none', soPriceOverride: 'none', soRemoveProcessingDate: 'none', skuCreate: 'none', skuEdit: 'none', scInvoices: 'none', scConsignment: 'edit', scProcurement: 'edit', scProducts: 'edit', productSetupEdit: 'none', scSuppliers: 'edit', scGoodsReceipt: 'edit', poAmendRaise: 'none', poAmendApprove: 'none', scProduction: 'edit', scHinlimStock: 'none', scTransportPlan: 'edit', scWarehouse: 'edit', scStockAdjustments: 'edit', scStockTransfers: 'edit', scStockTakes: 'edit', stockTakeSupervise: 'none', finance: 'none', deductions: 'none', owners: 'none', contracts: 'none', ledger: 'none', airbnbRecon: 'none', lockIncome: 'none', lockDeductions: 'none', lockO2: 'none', unlockStep: 'none', makeFinal: 'none', unlockFinal: 'none', performance: 'edit', comms: 'edit', reports: 'none', pricing: 'edit', reviews: 'edit', automations: 'edit', mail: 'none', users: 'none', integrations: 'none', settings: 'none', health: 'none', meetingRooms: 'none', renoClaimReview: 'none', designOverride: 'none', projectPic: 'none', passKeys: 'none', maintenanceJobList: 'none', maintenanceOutsource: 'none' },
  operations_manager: { myCommission: 'none', dashboard: 'full', portfolio: 'full', calendar: 'full', reservations: 'full', guests: 'full', operations: 'full', cleaning: 'full', cleaningPay: 'none', cleaningBilling: 'none', cleaningPrices: 'none', maintenance: 'full', properties: 'full', scheduledChanges: 'full', agentToLet: 'full', unitSettings: 'full', hr: 'none', serviceCases: 'full', serviceMetrics: 'full', serviceSettings: 'full', serviceMyCases: 'full', projects: 'full', projectDefects: 'full', projectHandover: 'full', projectFinances: 'full', projectSettings: 'full', scSales: 'full', scQuotations: 'full', scPackages: 'full', scVariationOrders: 'full', scDeliveryOrders: 'full', scDeliveryReturns: 'full', soPickSalesperson: 'none', soSeeAllOrders: 'none', renoTerms: 'none', renoTermsSigned: 'none', renoBillOwn: 'none', soPriceOverride: 'none', soRemoveProcessingDate: 'none', skuCreate: 'none', skuEdit: 'none', scInvoices: 'view', scConsignment: 'full', scProcurement: 'full', scProducts: 'full', productSetupEdit: 'none', scSuppliers: 'full', scGoodsReceipt: 'full', poAmendRaise: 'none', poAmendApprove: 'none', scProduction: 'full', scHinlimStock: 'none', scTransportPlan: 'full', scWarehouse: 'full', scStockAdjustments: 'full', scStockTransfers: 'full', scStockTakes: 'full', stockTakeSupervise: 'none', finance: 'view', deductions: 'view', owners: 'view', contracts: 'view', ledger: 'none', airbnbRecon: 'none', lockIncome: 'none', lockDeductions: 'none', lockO2: 'none', unlockStep: 'none', makeFinal: 'none', unlockFinal: 'none', performance: 'full', comms: 'full', reports: 'view', pricing: 'full', reviews: 'full', automations: 'full', mail: 'none', users: 'full', integrations: 'full', settings: 'full', health: 'full', meetingRooms: 'none', renoClaimReview: 'none', designOverride: 'none', projectPic: 'none', passKeys: 'none', maintenanceJobList: 'none', maintenanceOutsource: 'none' },
  finance_admin: { myCommission: 'none', dashboard: 'view', portfolio: 'view', calendar: 'view', reservations: 'view', guests: 'view', operations: 'view', cleaning: 'view', cleaningPay: 'none', cleaningBilling: 'none', cleaningPrices: 'none', maintenance: 'view', properties: 'view', scheduledChanges: 'view', agentToLet: 'view', unitSettings: 'view', hr: 'none', serviceCases: 'view', serviceMetrics: 'view', serviceSettings: 'view', serviceMyCases: 'view', projects: 'view', projectDefects: 'view', projectHandover: 'view', projectFinances: 'view', projectSettings: 'view', scSales: 'view', scQuotations: 'view', scPackages: 'view', scVariationOrders: 'view', scDeliveryOrders: 'view', scDeliveryReturns: 'view', soPickSalesperson: 'none', soSeeAllOrders: 'none', renoTerms: 'none', renoTermsSigned: 'none', renoBillOwn: 'none', soPriceOverride: 'none', soRemoveProcessingDate: 'none', skuCreate: 'none', skuEdit: 'none', scInvoices: 'full', scConsignment: 'view', scProcurement: 'view', scProducts: 'view', productSetupEdit: 'none', scSuppliers: 'view', scGoodsReceipt: 'view', poAmendRaise: 'none', poAmendApprove: 'none', scProduction: 'view', scHinlimStock: 'none', scTransportPlan: 'view', scWarehouse: 'view', scStockAdjustments: 'view', scStockTransfers: 'view', scStockTakes: 'view', stockTakeSupervise: 'none', finance: 'full', deductions: 'full', owners: 'full', contracts: 'full', ledger: 'full', airbnbRecon: 'none', lockIncome: 'none', lockDeductions: 'none', lockO2: 'none', unlockStep: 'none', makeFinal: 'none', unlockFinal: 'none', performance: 'full', comms: 'none', reports: 'full', pricing: 'full', reviews: 'full', automations: 'none', mail: 'none', users: 'none', integrations: 'full', settings: 'full', health: 'full', meetingRooms: 'none', renoClaimReview: 'none', designOverride: 'none', projectPic: 'none', passKeys: 'none', maintenanceJobList: 'none', maintenanceOutsource: 'none' },
};

test('the seeded rules give the levels of the old role chart', () => {
  // Migration 0172 copied each seeded Dream Crafter baseline to its three sidebar categories. Migration 0182 copied
  // Workspace to Home, Finance to Reports, Operations to Reservations and Units, and pinned the areas that changed
  // category (performance, comms, owners) to the level they had. Migration 0318 pinned reports, which moved from Reports
  // to Units (portfolio and performance already had their own rows).
  const dc = level => ({ 'group:Service cases': level, 'group:Projects': level, 'group:Supply chain': level });
  const staffDept = {
    'group:Operations': 'edit', 'group:Reservations': 'edit', 'group:Units': 'edit', ...dc('edit'), 'group:Growth': 'edit',
    reports: 'none', scInvoices: 'none', performance: 'edit', comms: 'edit', owners: 'none', contracts: 'none', deductions: 'none', airbnbRecon: 'none', lockIncome: 'none', lockDeductions: 'none', lockO2: 'none', unlockStep: 'none', myCommission: 'none',
  };
  const financeDept = {
    'group:Home': 'view', 'group:Reports': 'full', 'group:Reservations': 'view', 'group:Operations': 'view', 'group:Units': 'view',
    ...dc('view'), 'group:Finance': 'full', 'group:Growth': 'full', 'group:System': 'full',
    reports: 'full', scInvoices: 'full', comms: 'none', automations: 'none', users: 'none', performance: 'full', portfolio: 'view', owners: 'full', contracts: 'full', deductions: 'full', airbnbRecon: 'none', lockIncome: 'none', lockDeductions: 'none', lockO2: 'none', unlockStep: 'none', myCommission: 'none',
  };
  const managerPosition = {
    'group:Home': 'full', 'group:Reports': 'view', 'group:Reservations': 'full', 'group:Operations': 'full', 'group:Units': 'full',
    ...dc('full'), 'group:Finance': 'view', 'group:Growth': 'full', 'group:System': 'full',
    reports: 'view', scInvoices: 'view', ledger: 'none', performance: 'full', portfolio: 'full', comms: 'full', owners: 'view', contracts: 'view', deductions: 'view',
  };
  const people = {
    operations_staff: rules({ department: staffDept }),
    operations_manager: rules({ department: staffDept, position: managerPosition }),
    finance_admin: rules({ department: financeDept }),
  };
  for (const [role, r] of Object.entries(people)) {
    assert.equal(Object.keys(seeded[role]).length, AREAS.length, `${role} lists every area`);
    for (const a of AREAS) assert.equal(resolveFor(r, staff, a).level, seeded[role][a.key], `${role} ${a.key}`);
  }
});

test('Messages sits in Growth beside Pricing, Reviews and Automations (owner, 2 Nov 2026; migration 0200)', () => {
  const growth = AREAS.filter(a => a.group === 'Growth').map(a => a.key);
  assert.deepEqual(growth, ['pricing', 'reviews', 'comms', 'automations']);
  assert.ok(!AREAS.some(a => a.group === 'Reservations' && a.key === 'comms'));
});

test('a Growth baseline does not reach Messages where migration 0200 pinned it', () => {
  // A department whose Reservations baseline gave Messages Edit and whose Growth baseline is View: 0200 stores comms Edit.
  const r = rules({ department: { 'group:Reservations': 'edit', 'group:Growth': 'view', comms: 'edit' } });
  assert.equal(resolveFor(r, staff, AREAS.find(a => a.key === 'comms')).level, 'edit');
  assert.equal(resolveFor(r, staff, AREAS.find(a => a.key === 'pricing')).level, 'view');
});

test('each page split off a shared area reaches its own endpoints and shares the ones its siblings use', () => {
  const keysFor = (method, path) => routeAreas(method, path)?.map(a => a.key) ?? null;
  const expected = [
    ['GET', '/api/reservations/calendar', ['calendar']],
    ['GET', '/api/guests', ['guests']],
    ['GET', '/api/operations/day', ['operations']],
    ['GET', '/api/housekeeping/board', ['cleaning']],
    ['GET', '/api/maintenance/issues', ['maintenance']],
    ['POST', '/api/housekeeping/guest-left', ['operations', 'cleaning']],
    ['GET', '/api/operations/service-prices', ['cleaning', 'maintenance']],
    ['PATCH', '/api/operations/service-prices/x1', ['cleaning', 'maintenance']],
    ['PATCH', '/api/maintenance/skus/x1', ['cleaning', 'maintenance']],
    ['POST', '/api/housekeeping/price-raise', ['cleaning', 'maintenance']],
    ['GET', '/api/units', null],
    ['GET', '/api/units/scheduled-changes', ['scheduledChanges']],
    ['PATCH', '/api/units/x1', ['properties']],
    ['PATCH', '/api/lettings/x1', ['properties', 'agentToLet']],
    ['GET', '/api/access-credentials', ['properties', 'passKeys']],
    ['GET', '/api/access-credentials/x1', ['properties', 'passKeys']],
    ['PATCH', '/api/access-credentials/x1', ['properties']],
    ['POST', '/api/properties', ['properties', 'unitSettings']],
    ['GET', '/api/properties/x1/channels', ['properties']],
    ['GET', '/api/unit-layout-types', ['properties', 'unitSettings']],
    ['POST', '/api/unit-layout-types', ['unitSettings']],
    ['GET', '/api/contract-types', null],
    ['PATCH', '/api/contract-types/x1', ['unitSettings']],
    ['GET', '/api/contracts', ['contracts']],
    ['GET', '/api/owners', ['owners']],
    ['GET', '/api/banks', null],
    ['POST', '/api/banks', ['owners']],
    ['PATCH', '/api/banks/MBBE', ['owners']],
    ['GET', '/api/finance/deductions', ['deductions']],
    ['POST', '/api/expenses', ['finance', 'deductions']],
    ['GET', '/api/finance/expenses', ['finance']],
    ['GET', '/api/reviews', ['reviews']],
    ['PUT', '/api/rates', ['pricing']],
    ['GET', '/api/employees', ['hr']],
  ];
  for (const [method, path, keys] of expected) assert.deepEqual(keysFor(method, path), keys, `${method} ${path}`);
});

test('a shared endpoint takes the highest level the person has on any of its pages', () => {
  const best = highestLevelOf([{ area: area('cleaning'), level: 'view' }, { area: area('maintenance'), level: 'edit' }]);
  assert.deepEqual([best.area.key, best.level], ['maintenance', 'edit']);
  const tie = highestLevelOf([{ area: area('cleaning'), level: 'none' }, { area: area('maintenance'), level: 'none' }]);
  assert.equal(tie.level, 'none');
});

test('each company closes the other one\'s categories: The Conts closes Supply chain, Dream Crafter closes HR', () => {
  assert.equal(closedBySide('staff', 'conts', 'Supply chain'), true);
  assert.equal(closedBySide('staff', 'conts', 'Projects'), false);
  assert.equal(closedBySide('staff', 'dream_crafter', 'HR'), true);
  assert.equal(closedBySide('management', 'conts', 'Supply chain'), false);
  assert.equal(AREAS.some(a => a.key === 'dcHr'), false);
  for (const key of ['lockIncome', 'lockDeductions', 'lockO2', 'unlockStep']) assert.equal(area(key).group, 'Units', key);
});

test('every permission category is a section of the menu, so the chart reads like the sidebar (migration 0318)', async () => {
  const { NAV } = await import('./navigation.ts');
  const sections = new Set(NAV.map(group => group.label.toLowerCase()));
  const categoriesWithoutSection = [...new Set(AREAS.map(a => a.group))]
    .filter(group => !sections.has(group.toLowerCase()));
  assert.deepEqual(categoriesWithoutSection, []);
  assert.deepEqual(['portfolio', 'performance', 'reports'].map(key => area(key).group), ['Home', 'Home', 'Units']);
});

test('every menu screen names a permission area that exists, and only the powers given one by one have no screen', async () => {
  const { NAV } = await import('./navigation.ts');
  const { screensByArea } = await import('./areaScreens.ts');
  const menuOnlyAreas = ['account', 'itSupport'];
  const namedAreas = NAV.flatMap(group => group.items.flatMap(item => [item.area, ...(item.children ?? []).map(child => child.area)])).filter(Boolean);
  assert.deepEqual([...new Set(namedAreas)].filter(key => !area(key) && !menuOnlyAreas.includes(key)), []);
  const areasWithScreens = screensByArea();
  assert.deepEqual(AREAS.filter(a => !a.hidden && !areasWithScreens.has(a.key)).map(a => a.key),
    ['cleaningPay', 'cleaningBilling', 'cleaningPrices', 'maintenanceJobList', 'maintenanceOutsource', 'lockIncome', 'lockDeductions', 'lockO2', 'unlockStep', 'makeFinal', 'unlockFinal', 'designOverride', 'projectPic', 'soPickSalesperson', 'soSeeAllOrders', 'renoTerms', 'renoTermsSigned', 'soPriceOverride', 'soRemoveProcessingDate', 'renoBillOwn', 'skuCreate', 'skuEdit', 'productSetupEdit', 'poAmendRaise', 'poAmendApprove', 'stockTakeSupervise', 'renoClaimReview', 'meetingRooms']);
});

test('the chart lines list the menu screens an area covers, and stays empty when the area is one screen of its own name', async () => {
  const { screensLinesFor } = await import('./areaScreens.ts');
  assert.ok(screensLinesFor('ledger', 'Ledger').some(line => line.startsWith('Finance › Suppliers: Supplier bills')));
  assert.ok(screensLinesFor('finance', 'Finance').includes('Units › Owners: Owner statements, Owner payouts'));
  assert.deepEqual(screensLinesFor('dashboard', 'Dashboard'), []);
});

// Extra roles (migration 0349): the highest level any role gives, the person's own setting first.
const role = ({ position = {}, department = {} } = {}) => ({
  position: { rules: new Map(Object.entries(position)) },
  department: { rules: new Map(Object.entries(department)) },
});

test('the other company\'s groups: closed to a role narrowed to one company, open to an unnarrowed role and to the person', () => {
  const department = { 'group:Supply chain': 'edit' };
  assert.deepEqual(at({ ...rules({ department }), narrowedTo: 'both' }, 'scSales'), { level: 'edit', origin: 'department' });
  assert.deepEqual(at({ ...rules({ department }), narrowedTo: 'conts' }, 'scSales'), { level: 'none', origin: 'none' });
  assert.deepEqual(at({ ...rules({ department, user: { scSales: 'view' } }), narrowedTo: 'conts' }, 'scSales'), { level: 'view', origin: 'user' });
  const conts = { ...rules(), narrowedTo: 'conts', extra: [{ ...role({ department }), narrowedTo: 'both' }] };
  assert.deepEqual(at(conts, 'scSales'), { level: 'edit', origin: 'department' });
});

test('extra roles: each area takes the highest level any role gives', () => {
  const r = { ...rules({ department: { 'group:Finance': 'edit', scSales: 'none' } }), extra: [role({ position: { scSales: 'edit' }, department: { 'group:Finance': 'view' } })] };
  assert.deepEqual(at(r, 'scSales'), { level: 'edit', origin: 'position' });
  assert.deepEqual(at(r, 'finance'), { level: 'edit', origin: 'department' });
  assert.deepEqual(at(r, 'dashboard'), { level: 'none', origin: 'none' });
});

test('extra roles: the person\'s own setting still decides, even when lower', () => {
  const r = { ...rules({ user: { scSales: 'view' } }), extra: [role({ position: { scSales: 'full' } })] };
  assert.deepEqual(at(r, 'scSales'), { level: 'view', origin: 'user' });
});

test('extra roles: a power given one by one is not opened by another role\'s category baseline', () => {
  const r = { ...rules(), extra: [role({ department: { 'group:Units': 'full' } })] };
  assert.deepEqual(at(r, 'lockIncome'), { level: 'none', origin: 'none' });
  assert.deepEqual(at(r, 'owners'), { level: 'full', origin: 'department' });
});

test('extra roles: management and field accounts are unchanged', () => {
  const r = { ...rules(), extra: [role({ department: { 'group:Home': 'full' } })] };
  for (const a of AREAS) {
    assert.deepEqual(resolveFor(r, { kind: 'management' }, a), { level: 'full', origin: 'fixed' });
    assert.deepEqual(resolveFor(r, { kind: 'cleaning' }, a), { level: 'none', origin: 'none' });
  }
});
