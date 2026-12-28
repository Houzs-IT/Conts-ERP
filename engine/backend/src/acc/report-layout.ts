import { ACCOUNT_SECTIONS, defaultSectionFor } from '../scm/lib/account-sections';

export type ReportKey = 'pnl' | 'balance_sheet' | 'performance' | 'rp';

export type BlockDef = { key: string; title: string; sections: string[] };

const sectionsOfType = (type: string): string[] => ACCOUNT_SECTIONS.filter((s) => s.type === type).map((s) => s.section);
const ALL_SECTIONS: string[] = ACCOUNT_SECTIONS.map((s) => s.section);

export const REPORT_BLOCKS: Record<ReportKey, BlockDef[]> = {
  pnl: [
    { key: 'tradingIncome', title: 'Trading income', sections: ['SALES', 'SALES ADJUSTMENTS'] },
    { key: 'costOfSales', title: 'Cost of sales', sections: ['COST OF GOODS SOLD'] },
    { key: 'otherIncome', title: 'Other income', sections: ['OTHER INCOMES', 'EXTRA-ORDINARY INCOME'] },
    { key: 'expenses', title: 'Expenses', sections: ['EXPENSES'] },
    { key: 'taxation', title: 'Taxation', sections: ['TAXATION'] },
  ],
  balance_sheet: [
    { key: 'assets', title: 'Assets', sections: sectionsOfType('ASSET') },
    { key: 'liabilities', title: 'Liabilities', sections: sectionsOfType('LIABILITY') },
    { key: 'equity', title: 'Equity', sections: sectionsOfType('EQUITY') },
  ],
  performance: [
    { key: 'otherIncome', title: 'Other income', sections: ['OTHER INCOMES', 'EXTRA-ORDINARY INCOME'] },
    { key: 'expenses', title: 'Expenses', sections: ['EXPENSES'] },
  ],
  rp: [
    { key: 'accounts', title: 'Accounts — receipts and payments', sections: ALL_SECTIONS },
  ],
};

export const isReportKey = (s: unknown): s is ReportKey =>
  typeof s === 'string' && Object.prototype.hasOwnProperty.call(REPORT_BLOCKS, s);

export type Flow = 'in' | 'out' | 'net';
export type Side = 'in' | 'out';
export const FLOWS: readonly Flow[] = ['in', 'out', 'net'];
export const SIDES: readonly Side[] = ['in', 'out'];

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

export type ChartAccount = { code: string; name: string; type: string; parentCode: string | null; section: string | null };

export const LAYOUT_MAX_DEPTH = 8;
export const LAYOUT_MAX_ITEMS = 5000;
export const LAYOUT_MAX_LABEL = 80;

const sectionOf = (a: ChartAccount): string => a.section ?? defaultSectionFor(a.type, a.code);
const SECTION_ORDER = new Map(ACCOUNT_SECTIONS.map((s, i) => [s.section, i]));
const bySectionThenCode = (sections: string[]) => (a: ChartAccount, b: ChartAccount): number =>
  ((SECTION_ORDER.get(sectionOf(a)) ?? sections.indexOf(sectionOf(a))) - (SECTION_ORDER.get(sectionOf(b)) ?? sections.indexOf(sectionOf(b))))
  || a.code.localeCompare(b.code);

export function defaultLayout(report: ReportKey, accounts: ChartAccount[]): Layout {
  const blocks: Record<string, LayoutItem[]> = {};
  for (const block of REPORT_BLOCKS[report]) {
    const mine = accounts.filter((a) => block.sections.includes(sectionOf(a)));
    const codes = new Set(mine.map((a) => a.code));
    const under = new Map<string | null, ChartAccount[]>();
    for (const a of mine) {
      const parent = a.parentCode && codes.has(a.parentCode) && a.parentCode !== a.code ? a.parentCode : null;
      const list = under.get(parent) ?? [];
      list.push(a);
      under.set(parent, list);
    }
    for (const list of under.values()) list.sort(bySectionThenCode(block.sections));
    const seen = new Set<string>();
    const build = (a: ChartAccount, depth: number): LayoutItem => {
      seen.add(a.code);
      const kids = (under.get(a.code) ?? []).filter((k) => !seen.has(k.code));
      if (kids.length === 0 || depth >= LAYOUT_MAX_DEPTH - 1) return { kind: 'account', code: a.code };
      return { kind: 'category', id: `acc:${a.code}`, label: a.name, code: a.code, children: kids.map((k) => build(k, depth + 1)) };
    };
    const roots = under.get(null) ?? [];
    if (block.sections.length > 1) {
      blocks[block.key] = block.sections
        .map((s) => ({ kind: 'category' as const, id: `sec:${s}`, label: s, children: roots.filter((a) => sectionOf(a) === s).map((a) => build(a, 1)) }))
        .filter((c) => c.children.length > 0);
    } else {
      blocks[block.key] = roots.map((a) => build(a, 0));
    }
  }
  if (report === 'rp') blocks.accounts = wrapCashFlowSides(blocks.accounts ?? []);
  return { version: 1, blocks };
}

export type LayoutCheck = { ok: true; layout: Layout } | { ok: false; reason: string };

const ID_RE = /^[A-Za-z0-9:_./ -]{1,64}$/;

export function validateLayout(report: ReportKey, rawIn: unknown): LayoutCheck {
  const raw = report === 'rp' ? upgradeCashFlowLayout(rawIn) : rawIn;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'The layout must be an object.' };
  const top = raw as { version?: unknown; blocks?: unknown };
  if (top.version !== 1) return { ok: false, reason: 'The layout version must be 1.' };
  if (!top.blocks || typeof top.blocks !== 'object' || Array.isArray(top.blocks)) return { ok: false, reason: 'The layout needs its blocks.' };
  const wanted = REPORT_BLOCKS[report].map((b) => b.key);
  const given = Object.keys(top.blocks as object);
  const extra = given.filter((k) => !wanted.includes(k));
  if (extra.length > 0) return { ok: false, reason: `Unknown block: ${extra.join(', ')}.` };
  const cashFlow = report === 'rp';
  const ids = new Set<string>();
  const codes = new Set<string>();
  const inPlaced = new Set<string>();
  const outPlaced = new Set<string>();
  let count = 0;
  const walk = (items: unknown, depth: number, where: string, side: Side | null): LayoutItem[] | string => {
    if (!Array.isArray(items)) return `${where}: children must be a list.`;
    if (depth > LAYOUT_MAX_DEPTH) return `${where}: deeper than ${LAYOUT_MAX_DEPTH} levels.`;
    const out: LayoutItem[] = [];
    for (const it of items) {
      count += 1;
      if (count > LAYOUT_MAX_ITEMS) return `More than ${LAYOUT_MAX_ITEMS} items.`;
      if (!it || typeof it !== 'object') return `${where}: an item is not an object.`;
      const o = it as Record<string, unknown>;
      if (o.kind === 'account') {
        const code = typeof o.code === 'string' ? o.code.trim() : '';
        if (!code || code.length > 32) return `${where}: an account needs its code.`;
        if (cashFlow) {
          if (side === null) return `Cash Flow: ${code} must sit inside an In or Out category.`;
          const flow = typeof o.flow === 'string' && (FLOWS as readonly string[]).includes(o.flow) ? (o.flow as Flow) : side;
          if (flow !== 'out' && inPlaced.has(code)) return `${code}'s money in is placed twice.`;
          if (flow !== 'in' && outPlaced.has(code)) return `${code}'s money out is placed twice.`;
          if (flow !== 'out') inPlaced.add(code);
          if (flow !== 'in') outPlaced.add(code);
          out.push({ kind: 'account', code, flow });
        } else {
          if (codes.has(code)) return `${code} is placed twice.`;
          codes.add(code);
          out.push({ kind: 'account', code });
        }
      } else if (o.kind === 'subtotal') {
        if (!cashFlow || depth !== 1) return `${where}: a subtotal line belongs to the Cash Flow layout, at the top level.`;
        const id = typeof o.id === 'string' ? o.id.trim() : '';
        if (!ID_RE.test(id)) return `${where}: a subtotal needs an id (letters, digits, spaces, : _ . / -).`;
        if (ids.has(id)) return `Category id ${id} is used twice.`;
        ids.add(id);
        const label = typeof o.label === 'string' ? o.label.trim() : '';
        if (!label) return `Subtotal ${id} has no name.`;
        if (label.length > LAYOUT_MAX_LABEL) return `Subtotal ${id}: the name is longer than ${LAYOUT_MAX_LABEL} characters.`;
        out.push({ kind: 'subtotal', id, label });
      } else if (o.kind === 'category') {
        const id = typeof o.id === 'string' ? o.id.trim() : '';
        if (!ID_RE.test(id)) return `${where}: a category needs an id (letters, digits, spaces, : _ . / -).`;
        if (ids.has(id)) return `Category id ${id} is used twice.`;
        ids.add(id);
        const label = typeof o.label === 'string' ? o.label.trim() : '';
        if (!label) return `Category ${id} has no name.`;
        if (label.length > LAYOUT_MAX_LABEL) return `Category ${id}: the name is longer than ${LAYOUT_MAX_LABEL} characters.`;
        const code = typeof o.code === 'string' && o.code.trim() ? o.code.trim() : undefined;
        let hiddenFor: number[] | undefined;
        if (o.hiddenFor !== undefined) {
          if (!Array.isArray(o.hiddenFor) || !o.hiddenFor.every((n) => Number.isInteger(n))) return `Category ${id}: hiddenFor must list company ids.`;
          hiddenFor = [...new Set(o.hiddenFor as number[])].sort((a, b) => a - b);
        }
        let catSide: Side | undefined;
        let totalLabel: string | undefined;
        if (cashFlow) {
          if (depth === 1) {
            if (typeof o.flow !== 'string' || !(SIDES as readonly string[]).includes(o.flow)) return `Cash Flow: ${label} must be In or Out.`;
            catSide = o.flow as Side;
          }
          const tl = typeof o.totalLabel === 'string' ? o.totalLabel.trim() : '';
          if (tl.length > LAYOUT_MAX_LABEL) return `Category ${id}: the subtotal name is longer than ${LAYOUT_MAX_LABEL} characters.`;
          if (tl) totalLabel = tl;
        }
        const children = walk(o.children ?? [], depth + 1, `Category ${label}`, cashFlow ? (catSide ?? side) : null);
        if (typeof children === 'string') return children;
        const cat: LayoutCategory = { kind: 'category', id, label, children };
        if (code) cat.code = code;
        if (hiddenFor && hiddenFor.length > 0) cat.hiddenFor = hiddenFor;
        if (catSide) cat.flow = catSide;
        if (totalLabel) cat.totalLabel = totalLabel;
        out.push(cat);
      } else {
        return `${where}: an item must be an account, a category or a subtotal.`;
      }
    }
    return out;
  };
  const blocks: Record<string, LayoutItem[]> = {};
  for (const key of wanted) {
    const items = walk((top.blocks as Record<string, unknown>)[key] ?? [], 1, `Block ${key}`, null);
    if (typeof items === 'string') return { ok: false, reason: items };
    blocks[key] = items;
  }
  return { ok: true, layout: { version: 1, blocks } };
}

export type LaidLine = {
  code: string;
  name: string;
  amountSen: number;
  key?: string;
  label?: string;
  cells?: Record<string, number>;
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

export const pctOf = (sen: number, baseSen: number | null): number | null =>
  baseSen === null || baseSen === 0 ? null : Math.round((sen / baseSen) * 1000) / 10;

const keyOf = (l: LaidLine): string => l.key ?? l.code;

export const laidLineNode = (l: LaidLine, baseSen: number | null): LaidNode => {
  const key = keyOf(l);
  const node: LaidNode = {
    kind: 'account', id: `acc:${key}`, label: l.label ?? `${l.code} · ${l.name}`, code: l.code, key,
    amountSen: l.amountSen, pct: pctOf(l.amountSen, baseSen), children: [],
  };
  if (l.cells) node.cells = { ...l.cells };
  return node;
};

const sumCells = (nodes: LaidNode[]): Record<string, number> | undefined => {
  let any = false;
  const out: Record<string, number> = {};
  for (const n of nodes) {
    if (!n.cells) continue;
    any = true;
    for (const [k, v] of Object.entries(n.cells)) out[k] = (out[k] ?? 0) + v;
  }
  return any ? out : undefined;
};

const groupNode = (kind: 'category' | 'unassigned', id: string, label: string, kids: LaidNode[], baseSen: number | null): LaidNode => {
  const amountSen = kids.reduce((s, n) => s + n.amountSen, 0);
  const node: LaidNode = { kind, id, label, amountSen, pct: pctOf(amountSen, baseSen), children: kids };
  const cells = sumCells(kids);
  if (cells) node.cells = cells;
  return node;
};

export function layOutBlock(items: LayoutItem[], lines: LaidLine[], companyId: number, baseSen: number | null): LaidNode[] {
  const byCode = new Map<string, LaidLine[]>();
  for (const l of lines) byCode.set(l.code, [...(byCode.get(l.code) ?? []), l]);
  const placed = new Set<string>();
  const take = (code: string | undefined): LaidNode[] => {
    if (!code) return [];
    const ls = (byCode.get(code) ?? []).filter((l) => !placed.has(keyOf(l)));
    for (const l of ls) placed.add(keyOf(l));
    return ls.map((l) => laidLineNode(l, baseSen));
  };
  const walk = (list: LayoutItem[]): LaidNode[] => {
    const out: LaidNode[] = [];
    for (const it of list) {
      if (it.kind === 'account') {
        out.push(...take(it.code));
        continue;
      }
      if (it.kind === 'subtotal') continue;
      if (it.hiddenFor?.includes(companyId)) continue;
      const kids: LaidNode[] = [...take(it.code), ...walk(it.children)];
      if (kids.length === 0) continue;
      const node = groupNode('category', it.id, it.label, kids, baseSen);
      if (it.code) node.code = it.code;
      out.push(node);
    }
    return out;
  };
  const nodes = walk(items);
  const rest = lines.filter((l) => !placed.has(keyOf(l))).map((l) => laidLineNode(l, baseSen));
  if (rest.length > 0) nodes.push(groupNode('unassigned', 'unassigned', 'Unassigned', rest, baseSen));
  return nodes;
}

export const laidDepth = (nodes: LaidNode[]): number =>
  nodes.reduce((d, n) => Math.max(d, 1 + (n.children.length > 0 ? laidDepth(n.children) : 0)), 0);

const SIDE_ID = { in: 'side:in', out: 'side:out' } as const;

export function wrapCashFlowSides(items: LayoutItem[]): LayoutItem[] {
  const retag = (list: LayoutItem[], side: Side): LayoutItem[] => list.flatMap((it): LayoutItem[] => {
    if (it.kind === 'account') return [{ kind: 'account', code: it.code, flow: side }];
    if (it.kind === 'subtotal') return [];
    const cat: LayoutCategory = { kind: 'category', id: `${side}:${it.id}`, label: it.label, children: retag(it.children, side) };
    if (it.code) cat.code = it.code;
    if (it.hiddenFor && it.hiddenFor.length > 0) cat.hiddenFor = [...it.hiddenFor];
    return [cat];
  });
  return [
    { kind: 'category', id: SIDE_ID.in, label: 'RECEIPTS', flow: 'in', totalLabel: 'Total receipts', children: retag(items, 'in') },
    { kind: 'category', id: SIDE_ID.out, label: 'PAYMENTS', flow: 'out', totalLabel: 'Total payments', children: retag(items, 'out') },
  ];
}

export const isCashFlowTyped = (items: unknown): boolean =>
  Array.isArray(items) && items.every((it) => {
    if (!it || typeof it !== 'object') return false;
    const o = it as Record<string, unknown>;
    return o.kind === 'subtotal' || (o.kind === 'category' && (o.flow === 'in' || o.flow === 'out'));
  });

const hasDirections = (items: unknown): boolean =>
  Array.isArray(items) && items.some((it) => {
    if (!it || typeof it !== 'object') return false;
    const o = it as Record<string, unknown>;
    return o.kind === 'subtotal' || o.flow !== undefined || o.totalLabel !== undefined || hasDirections(o.children);
  });

export function upgradeCashFlowLayout(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const top = raw as { version?: unknown; blocks?: unknown };
  if (top.version !== 1 || !top.blocks || typeof top.blocks !== 'object' || Array.isArray(top.blocks)) return raw;
  const items = (top.blocks as Record<string, unknown>).accounts;
  if (!Array.isArray(items) || hasDirections(items)) return raw;
  return { version: 1, blocks: { accounts: wrapCashFlowSides(items as LayoutItem[]) } };
}

export type CashFlowLaid = {
  nodes: LaidNode[];
  inSen: number;
  outSen: number;
};

const scaled = (cells: Record<string, number> | undefined, by: 1 | -1): Record<string, number> | undefined =>
  cells ? Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, by * v])) : undefined;
const addCells = (a: Record<string, number> | undefined, b: Record<string, number> | undefined): Record<string, number> | undefined => {
  if (!a && !b) return undefined;
  const out: Record<string, number> = { ...(a ?? {}) };
  for (const [k, v] of Object.entries(b ?? {})) out[k] = (out[k] ?? 0) + v;
  return out;
};

export function layOutCashFlow(items: LayoutItem[], receipts: LaidLine[], payments: LaidLine[], companyId: number): CashFlowLaid {
  const byCode = (lines: LaidLine[]): Map<string, LaidLine[]> => {
    const m = new Map<string, LaidLine[]>();
    for (const l of lines) m.set(l.code, [...(m.get(l.code) ?? []), l]);
    return m;
  };
  const inBy = byCode(receipts);
  const outBy = byCode(payments);
  const inPlaced = new Set<string>();
  const outPlaced = new Set<string>();
  const leaf = (l: LaidLine, by: 1 | -1, flow: Flow): LaidNode => {
    const node = laidLineNode({ ...l, amountSen: by * l.amountSen, cells: scaled(l.cells, by) }, null);
    node.id = `${flow}:${node.id}`;
    node.flow = flow;
    return node;
  };
  const take = (code: string, flow: Flow, side: Side): LaidNode[] => {
    if (flow === 'in' || flow === 'out') {
      const placed = flow === 'in' ? inPlaced : outPlaced;
      const ls = ((flow === 'in' ? inBy : outBy).get(code) ?? []).filter((l) => !placed.has(keyOf(l)));
      for (const l of ls) placed.add(keyOf(l));
      return ls.map((l) => leaf(l, flow === side ? 1 : -1, flow));
    }
    const ins = (inBy.get(code) ?? []).filter((l) => !inPlaced.has(keyOf(l)));
    const outs = (outBy.get(code) ?? []).filter((l) => !outPlaced.has(keyOf(l)));
    for (const l of ins) inPlaced.add(keyOf(l));
    for (const l of outs) outPlaced.add(keyOf(l));
    const keys = [...new Set([...ins, ...outs].map(keyOf))];
    return keys.map((key) => {
      const i = ins.find((l) => keyOf(l) === key);
      const o = outs.find((l) => keyOf(l) === key);
      const src = i ?? o!;
      const sign: 1 | -1 = side === 'in' ? 1 : -1;
      const amountSen = sign * ((i?.amountSen ?? 0) - (o?.amountSen ?? 0));
      const cells = addCells(scaled(i?.cells, sign), scaled(o?.cells, sign === 1 ? -1 : 1));
      const node = laidLineNode({ ...src, amountSen, cells }, null);
      node.id = `net:${node.id}`;
      node.flow = 'net';
      return node;
    });
  };
  const walk = (list: LayoutItem[], side: Side): LaidNode[] => {
    const out: LaidNode[] = [];
    for (const it of list) {
      if (it.kind === 'account') { out.push(...take(it.code, it.flow ?? side, side)); continue; }
      if (it.kind === 'subtotal') continue;
      if (it.hiddenFor?.includes(companyId)) continue;
      const kids: LaidNode[] = [...(it.code ? take(it.code, side, side) : []), ...walk(it.children, side)];
      if (kids.length === 0) continue;
      const node = groupNode('category', it.id, it.label, kids, null);
      if (it.code) node.code = it.code;
      out.push(node);
    }
    return out;
  };
  type Top = { node: LaidNode; side: Side | null };
  const tops: Top[] = [];
  for (const it of items) {
    if (it.kind === 'account') continue;
    if (it.kind === 'subtotal') { tops.push({ node: { kind: 'subtotal', id: it.id, label: it.label, amountSen: 0, pct: null, children: [] }, side: null }); continue; }
    const side = it.flow ?? 'in';
    if (it.hiddenFor?.includes(companyId)) continue;
    const kids = walk(it.children, side);
    const node = groupNode('category', it.id, it.label, kids, null);
    node.flow = side;
    node.totalLabel = it.totalLabel ?? `Total ${it.label}`;
    if (it.code) node.code = it.code;
    tops.push({ node, side });
  }
  const restIn = receipts.filter((l) => !inPlaced.has(keyOf(l))).map((l) => leaf(l, 1, 'in'));
  const restOut = payments.filter((l) => !outPlaced.has(keyOf(l))).map((l) => leaf(l, 1, 'out'));
  if (restIn.length > 0) {
    const node = groupNode('unassigned', 'unassigned:in', 'Unassigned receipts', restIn, null);
    node.flow = 'in'; node.totalLabel = 'Total unassigned receipts';
    tops.push({ node, side: 'in' });
  }
  if (restOut.length > 0) {
    const node = groupNode('unassigned', 'unassigned:out', 'Unassigned payments', restOut, null);
    node.flow = 'out'; node.totalLabel = 'Total unassigned payments';
    tops.push({ node, side: 'out' });
  }
  const inSen = tops.filter((t) => t.side === 'in').reduce((s, t) => s + t.node.amountSen, 0);
  const outSen = tops.filter((t) => t.side === 'out').reduce((s, t) => s + t.node.amountSen, 0);
  const withPct = (n: LaidNode, base: number | null): void => {
    n.pct = pctOf(n.amountSen, base);
    for (const k of n.children) withPct(k, base);
  };
  let running = 0;
  let runningCells: Record<string, number> | undefined;
  for (const t of tops) {
    if (t.side === null) {
      t.node.amountSen = running;
      if (runningCells) t.node.cells = { ...runningCells };
      continue;
    }
    withPct(t.node, t.side === 'in' ? (inSen || null) : (outSen || null));
    const by: 1 | -1 = t.side === 'in' ? 1 : -1;
    running += by * t.node.amountSen;
    runningCells = addCells(runningCells, scaled(t.node.cells, by));
  }
  return { nodes: tops.map((t) => t.node), inSen, outSen };
}
