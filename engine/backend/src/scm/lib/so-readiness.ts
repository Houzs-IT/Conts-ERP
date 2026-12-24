import { isServiceLine } from '../shared';

export const MAIN_CATEGORY_ORDER = ['BEDFRAME', 'SOFA', 'MATTRESS'] as const;

export const MAIN_CATEGORIES = new Set<string>(MAIN_CATEGORY_ORDER);

export function normCategory(raw: string | null | undefined): string {
  const g = (raw ?? '').trim().toUpperCase();
  if (g.includes('BEDFRAME')) return 'BEDFRAME';
  if (g.includes('SOFA'))     return 'SOFA';
  if (g.includes('MATTRESS')) return 'MATTRESS';
  if (g.includes('ACCESSOR')) return 'ACCESSORY';
  if (g.includes('SERVICE'))  return 'SERVICE';
  return 'OTHERS';
}

export type ReadinessLine = {
  item_group: string | null;
  item_code?: string | null;
  category?: string | null;
  stock_status: 'PENDING' | 'READY' | string;
  cancelled?: boolean | null;
  fulfilled?: boolean | null;
};

export type ReadinessSummary = {
  mainCount:    number;
  mainReady:    number;
  accCount:     number;
  accReady:     number;
  svcCount:     number;
  isMainReady:  boolean;
  isFullyReady: boolean;
  isShipReady:  boolean;
  stockRemark:  string;
  readyCategories: string[];
  pendingCategories: string[];
};

export function summariseReadiness(lines: ReadinessLine[]): ReadinessSummary {
  const live = lines.filter((l) => !l.cancelled);
  let mainCount = 0, mainReady = 0, accCount = 0, accReady = 0, svcCount = 0, fulCount = 0, svcOpen = 0;
  const mainByCat = new Map<string, { total: number; ready: number }>();
  const pendingMainCats = new Set<string>();
  let anyAccPending = false;

  for (const l of live) {
    if (isServiceLine({ itemGroup: l.item_group, itemCode: l.item_code, category: l.category })) {
      svcCount += 1;
      if (l.stock_status !== 'READY' && !/^(SVC-|RENO-)/i.test(l.item_code ?? '')) svcOpen += 1;
      continue;
    }
    if (l.fulfilled === true) {
      fulCount += 1;
      continue;
    }
    const cat = normCategory(l.item_group);
    const isMain = MAIN_CATEGORIES.has(cat);
    const isReady = l.stock_status === 'READY';
    if (isMain) {
      mainCount += 1;
      const cell = mainByCat.get(cat) ?? { total: 0, ready: 0 };
      cell.total += 1;
      if (isReady) { mainReady += 1; cell.ready += 1; }
      else pendingMainCats.add(cat);
      mainByCat.set(cat, cell);
    } else {
      accCount += 1;
      if (isReady) accReady += 1;
      else anyAccPending = true;
    }
  }

  const liveCount = mainCount + accCount + svcCount + fulCount;

  const isMainReady  = mainCount > 0 ? mainReady === mainCount : true;
  const isFullyReady = liveCount > 0 && mainReady === mainCount && accReady === accCount;
  const isShipReady  = mainCount > 0 ? isMainReady : isFullyReady;

  const readyCats: string[] = [];
  for (const cat of MAIN_CATEGORY_ORDER) {
    const cell = mainByCat.get(cat);
    if (cell && cell.total > 0 && cell.ready === cell.total) readyCats.push(cat);
  }
  if (accCount > 0 && accReady === accCount) readyCats.push('ACC');

  const pc = [...pendingMainCats].sort();
  if (anyAccPending) pc.push('ACC');

  let stockRemark: string;
  if (liveCount === 0) {
    stockRemark = '';
  } else if (isFullyReady && svcOpen === 0) {
    stockRemark = 'READY';
  } else if (mainCount > 0 && isMainReady) {
    stockRemark = 'PARTIAL';
  } else {
    stockRemark = readyCats.join('/');
  }

  return { mainCount, mainReady, accCount, accReady, svcCount, isMainReady, isFullyReady, isShipReady, stockRemark, readyCategories: readyCats, pendingCategories: pc };
}
