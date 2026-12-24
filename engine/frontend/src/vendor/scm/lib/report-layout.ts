import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';

export type ReportKey = 'pnl' | 'balance_sheet' | 'performance' | 'rp';

export const REPORT_TITLES: Record<ReportKey, string> = {
  pnl: 'P&L', balance_sheet: 'Balance Sheet', performance: 'Performance P&L', rp: 'Cash Flow',
};

export type Flow = 'in' | 'out' | 'net';
export type Side = 'in' | 'out';

export type LayoutAccount = {
  kind: 'account';
  code: string;
  flow?: Flow;
};
export type LayoutCategory = {
  kind: 'category';
  id: string;
  label: string;
  code?: string;
  hiddenFor?: number[];
  flow?: Side;
  totalLabel?: string;
  children: LayoutItem[];
};
export type LayoutSubtotal = { kind: 'subtotal'; id: string; label: string };
export type LayoutItem = LayoutAccount | LayoutCategory | LayoutSubtotal;
export type Layout = { version: 1; blocks: Record<string, LayoutItem[]> };

export type LayoutBlockDef = { key: string; title: string; sections: string[] };
export type LayoutAccountRow = {
  code: string; name: string; type: string; parentCode: string | null; section: string | null;
  perCompany: Partial<Record<number, { active: boolean }>>;
};
export type LayoutCompany = { id: number; code: string };

export type ReportLayoutResponse = {
  report: ReportKey;
  blocks: LayoutBlockDef[];
  stored: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  layout: Layout;
  companies: LayoutCompany[];
  accounts: LayoutAccountRow[];
};

export type LaidNode = {
  kind: 'category' | 'account' | 'unassigned' | 'subtotal';
  id: string;
  label: string;
  code?: string;
  key?: string;
  amountSen: number;
  pct: number | null;
  cells?: Record<string, number>;
  flow?: Flow;
  totalLabel?: string;
  children: LaidNode[];
};

export const leafKeys = (n: LaidNode): string[] =>
  n.children.length === 0 ? (n.key ? [n.key] : []) : n.children.flatMap(leafKeys);

export const leafCodes = (n: LaidNode): string[] =>
  n.kind === 'account' && n.code ? [n.code] : n.children.flatMap(leafCodes);

export const ledgerHref = (codes: string[], from: string, to: string, department = ''): string =>
  `/scm/accounting?tab=gl&accounts=${encodeURIComponent(codes.join(','))}&from=${from}&to=${to}${department ? `&department=${department}` : ''}`;

export type FlatLaid = { node: LaidNode; depth: number };
export const flattenLaid = (nodes: LaidNode[], depth = 1): FlatLaid[] =>
  nodes.flatMap((node) => [{ node, depth }, ...flattenLaid(node.children, depth + 1)]);

export type FoldableLine = { id: string; depth: number };

export const foldsChildren = (lines: FoldableLine[], i: number): boolean => {
  return i + 1 < lines.length && lines[i + 1]!.depth > lines[i]!.depth;
};

export const folderOpen = (line: FoldableLine, level: number | 'all', open: Record<string, boolean>): boolean =>
  open[line.id] ?? (level === 'all' || line.depth < level);

export const linesVisible = <L extends FoldableLine>(lines: L[], level: number | 'all', open: Record<string, boolean>): L[] => {
  const shown: L[] = [];
  const stack: Array<{ depth: number; open: boolean }> = [];
  lines.forEach((l, i) => {
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= l.depth) stack.pop();
    if (stack.every((s) => s.open)) shown.push(l);
    if (foldsChildren(lines, i)) stack.push({ depth: l.depth, open: folderOpen(l, level, open) });
  });
  return shown;
};

export const useReportLayout = (report: ReportKey, enabled = true) => useQuery({
  queryKey: ['report-layout', report],
  queryFn: () => authedFetch<ReportLayoutResponse>(`/accounting/reports/layout?report=${report}`),
  enabled,
  staleTime: 30_000,
});

type SaveResponse = { ok: boolean; stored: boolean; layout: Layout; updatedAt: string | null; updatedBy: string | null };

const REPORT_QUERY_KEYS: Record<ReportKey, string> = {
  pnl: 'report-pnl', balance_sheet: 'report-bs', performance: 'report-performance', rp: 'report-rp',
};

export const useSaveReportLayout = (report: ReportKey) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (layout: Layout) =>
      authedFetch<SaveResponse>(`/accounting/reports/layout?report=${report}`, { method: 'PUT', body: JSON.stringify({ layout }) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['report-layout', report] });
      void qc.invalidateQueries({ queryKey: [REPORT_QUERY_KEYS[report]] });
    },
  });
};

export const useResetReportLayout = (report: ReportKey) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authedFetch<SaveResponse>(`/accounting/reports/layout?report=${report}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['report-layout', report] });
      void qc.invalidateQueries({ queryKey: [REPORT_QUERY_KEYS[report]] });
    },
  });
};

export const pctOf = (sen: number, baseSen: number | null): number | null =>
  baseSen === null || baseSen === 0 ? null : Math.round((sen / baseSen) * 1000) / 10;

export const fmtPct = (pct: number | null): string => (pct === null ? '—' : `${pct.toFixed(1)}%`);

export const laidDepth = (nodes: LaidNode[]): number =>
  nodes.reduce((d, n) => Math.max(d, 1 + (n.children.length > 0 ? laidDepth(n.children) : 0)), 0);

export const accountKey = (code: string, flow?: Flow): string => (flow ? `a:${flow}:${code}` : `a:${code}`);
export const itemKey = (it: LayoutItem): string => (it.kind === 'account' ? accountKey(it.code, it.flow) : it.id);

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

type Located = { list: LayoutItem[]; index: number; item: LayoutItem };

const locate = (items: LayoutItem[], key: string): Located | null => {
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]!;
    if (itemKey(it) === key) return { list: items, index: i, item: it };
    if (it.kind === 'category') {
      const hit = locate(it.children, key);
      if (hit) return hit;
    }
  }
  return null;
};

const contains = (it: LayoutItem, key: string): boolean =>
  it.kind === 'category' && it.children.some((k) => itemKey(k) === key || contains(k, key));

export const blockOfKey = (layout: Layout, key: string): string | null => {
  for (const [block, items] of Object.entries(layout.blocks)) if (locate(items, key)) return block;
  return null;
};

export function moveWithinSiblings(layout: Layout, block: string, key: string, delta: -1 | 1): Layout {
  const next = clone(layout);
  const hit = locate(next.blocks[block] ?? [], key);
  if (!hit) return layout;
  const to = hit.index + delta;
  if (to < 0 || to >= hit.list.length) return layout;
  const [item] = hit.list.splice(hit.index, 1);
  hit.list.splice(to, 0, item!);
  return next;
}

export function renameCategory(layout: Layout, id: string, label: string): Layout {
  const next = clone(layout);
  for (const items of Object.values(next.blocks)) {
    const hit = locate(items, id);
    if (hit && (hit.item.kind === 'category' || hit.item.kind === 'subtotal')) { hit.item.label = label; return next; }
  }
  return layout;
}

export function addCategory(layout: Layout, block: string, parentId: string | null, label: string, id: string): Layout {
  const next = clone(layout);
  const items = next.blocks[block] ?? (next.blocks[block] = []);
  const cat: LayoutCategory = { kind: 'category', id, label, children: [] };
  if (parentId === null) { items.push(cat); return next; }
  const hit = locate(items, parentId);
  if (!hit || hit.item.kind !== 'category') return layout;
  hit.item.children.push(cat);
  return next;
}

export function removeCategory(layout: Layout, id: string): Layout {
  const next = clone(layout);
  for (const items of Object.values(next.blocks)) {
    const hit = locate(items, id);
    if (hit && hit.item.kind === 'category') {
      hit.list.splice(hit.index, 1, ...hit.item.children);
      return next;
    }
  }
  return layout;
}

export function setCategoryTick(layout: Layout, id: string, companyId: number, shown: boolean): Layout {
  const next = clone(layout);
  for (const items of Object.values(next.blocks)) {
    const hit = locate(items, id);
    if (!hit || hit.item.kind !== 'category') continue;
    const hidden = new Set(hit.item.hiddenFor ?? []);
    if (shown) hidden.delete(companyId); else hidden.add(companyId);
    if (hidden.size > 0) hit.item.hiddenFor = [...hidden].sort((a, b) => a - b);
    else delete hit.item.hiddenFor;
    return next;
  }
  return layout;
}

export type DropTarget =
  | { kind: 'into'; categoryId: string }
  | { kind: 'before'; key: string }
  | { kind: 'end' };

export function placeItem(layout: Layout, block: string, item: LayoutItem, target: DropTarget): Layout {
  const key = itemKey(item);
  if (target.kind === 'into' && (target.categoryId === key || contains(item, target.categoryId))) return layout;
  if (target.kind === 'before' && (target.key === key || contains(item, target.key))) return layout;
  if (item.kind === 'subtotal' && (target.kind === 'into' || (target.kind === 'before' && !(layout.blocks[block] ?? []).some((it) => itemKey(it) === target.key)))) return layout;
  const next = clone(layout);
  const items = next.blocks[block] ?? (next.blocks[block] = []);
  const was = locate(items, key);
  const moving: LayoutItem = was ? was.item : clone(item);
  if (was) was.list.splice(was.index, 1);
  if (target.kind === 'end') { items.push(moving); return next; }
  if (target.kind === 'into') {
    const cat = locate(items, target.categoryId);
    if (!cat || cat.item.kind !== 'category') return layout;
    cat.item.children.push(moving);
    return next;
  }
  const at = locate(items, target.key);
  if (!at) return layout;
  at.list.splice(at.index, 0, moving);
  return next;
}

export function unplaceAccount(layout: Layout, block: string, code: string, flow?: Flow): Layout {
  const next = clone(layout);
  const hit = locate(next.blocks[block] ?? [], accountKey(code, flow));
  if (!hit || hit.item.kind !== 'account') return layout;
  hit.list.splice(hit.index, 1);
  return next;
}

const placedCodes = (items: LayoutItem[], into = new Set<string>()): Set<string> => {
  for (const it of items) {
    if (it.kind === 'account') into.add(it.code);
    else if (it.kind === 'category') { if (it.code) into.add(it.code); placedCodes(it.children, into); }
  }
  return into;
};

const placedOnSide = (items: LayoutItem[], wanted: Side): Set<string> => {
  const into = new Set<string>();
  const walk = (list: LayoutItem[], side: Side): void => {
    for (const it of list) {
      if (it.kind === 'subtotal') continue;
      if (it.kind === 'account') { const f = it.flow ?? side; if (f === wanted || f === 'net') into.add(it.code); continue; }
      if (it.code && side === wanted) into.add(it.code);
      walk(it.children, side);
    }
  };
  for (const it of items) if (it.kind === 'category') walk([it], it.flow ?? 'in');
  return into;
};

export function unplacedAccounts(layout: Layout, block: LayoutBlockDef, accounts: LayoutAccountRow[], side?: Side): LayoutAccountRow[] {
  const items = layout.blocks[block.key] ?? [];
  const placed = side ? placedOnSide(items, side) : placedCodes(items);
  return accounts
    .filter((a) => a.section !== null && block.sections.includes(a.section) && !placed.has(a.code))
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function setCategoryFlow(layout: Layout, id: string, side: Side): Layout {
  const next = clone(layout);
  for (const items of Object.values(next.blocks)) {
    const top = items.find((it) => it.kind === 'category' && it.id === id);
    if (top && top.kind === 'category') { top.flow = side; return next; }
  }
  return layout;
}

export function setTotalLabel(layout: Layout, id: string, label: string): Layout {
  const next = clone(layout);
  for (const items of Object.values(next.blocks)) {
    const hit = locate(items, id);
    if (!hit || hit.item.kind !== 'category') continue;
    if (label.trim()) hit.item.totalLabel = label; else delete hit.item.totalLabel;
    return next;
  }
  return layout;
}

export function setAccountFlow(layout: Layout, block: string, key: string, flow: Flow): Layout {
  const next = clone(layout);
  const hit = locate(next.blocks[block] ?? [], key);
  if (!hit || hit.item.kind !== 'account') return layout;
  hit.item.flow = flow;
  return next;
}

export function addSubtotal(layout: Layout, block: string, label: string, id: string): Layout {
  const next = clone(layout);
  const items = next.blocks[block] ?? (next.blocks[block] = []);
  items.push({ kind: 'subtotal', id, label });
  return next;
}

export function removeSubtotal(layout: Layout, id: string): Layout {
  const next = clone(layout);
  for (const items of Object.values(next.blocks)) {
    const at = items.findIndex((it) => it.kind === 'subtotal' && it.id === id);
    if (at >= 0) { items.splice(at, 1); return next; }
  }
  return layout;
}

export const newSubtotalId = (now = Date.now(), salt = Math.floor(Math.random() * 46_656)): string =>
  `sub:${now.toString(36)}${salt.toString(36).padStart(3, '0')}`;

export const categoryIds = (layout: Layout): string[] => {
  const out: string[] = [];
  const walk = (items: LayoutItem[]): void => {
    for (const it of items) if (it.kind === 'category') { out.push(it.id); walk(it.children); }
  };
  for (const items of Object.values(layout.blocks)) walk(items);
  return out;
};

export const newCategoryId = (now = Date.now(), salt = Math.floor(Math.random() * 46_656)): string =>
  `cat:${now.toString(36)}${salt.toString(36).padStart(3, '0')}`;
