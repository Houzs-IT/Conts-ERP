import { orderSofaCellsLeftToRight, type Rot } from './sofa-build';

export interface RawSoDisplayLine {
  item_code: string;
  description?: string | null;
  description2?: string | null;
  qty?: number | null;
  unit_price_sen?: number | null;
  discount_sen?: number | null;
  total_sen?: number | null;
  variants?: unknown;
  remark?: string | null;
}

export interface SoDisplayGroup<T extends RawSoDisplayLine> {
  kind: 'single' | 'sofa-build';
  lines: T[];
  display?: {
    itemCode: string;
    description: string;
    composition: string | null;
    description2: string | null;
    qty: number;
    unitPriceSen: number;
    discountSen: number;
    totalSen: number;
    remark: string | null;
  };
}

const readVariants = (line: RawSoDisplayLine): Record<string, unknown> | null =>
  line.variants && typeof line.variants === 'object' && !Array.isArray(line.variants)
    ? (line.variants as Record<string, unknown>)
    : null;

const readBuildKey = (line: RawSoDisplayLine): string | null => {
  const v = readVariants(line);
  const k = v?.buildKey;
  return typeof k === 'string' && k.trim() !== '' ? k : null;
};

const readCellIndex = (line: RawSoDisplayLine): number => {
  const v = readVariants(line);
  const idx = v?.cellIndex;
  return typeof idx === 'number' && Number.isFinite(idx) ? idx : Number.MAX_SAFE_INTEGER;
};

const modelTokenOf = (itemCode: string): string | null => {
  const idx = itemCode.lastIndexOf('-');
  return idx > 0 ? itemCode.slice(0, idx) : null;
};

const moduleCodeOf = (itemCode: string): string =>
  itemCode.slice(itemCode.lastIndexOf('-') + 1);

const compositionOf = <T extends RawSoDisplayLine>(lines: T[]): string | null => {
  const codes = lines.map((l) => moduleCodeOf(l.item_code)).filter(Boolean);
  if (codes.length > 0) return codes.join(' + ');
  const v = readVariants(lines[0]!);
  const summary = v?.summary;
  if (typeof summary === 'string' && summary.trim() !== '') {
    const first = summary.split('·')[0]?.trim();
    if (first) return first;
  }
  return null;
};

const orderSofaGroupLines = <T extends RawSoDisplayLine>(group: T[]): T[] => {
  const byCellIndex = [...group].sort((a, b) => readCellIndex(a) - readCellIndex(b));
  const wrapped: Array<{ row: T; moduleId: string; x: number; y: number; rot: Rot }> = [];
  for (const l of byCellIndex) {
    const v = readVariants(l);
    const x = typeof v?.x === 'number' && Number.isFinite(v.x) ? v.x : null;
    const y = typeof v?.y === 'number' && Number.isFinite(v.y) ? v.y : null;
    const rot = typeof v?.rot === 'number' ? ((((v.rot % 360) + 360) % 360) as Rot) : 0;
    const moduleId = moduleCodeOf(l.item_code);
    if (x === null || y === null || !moduleId) return byCellIndex;
    wrapped.push({ row: l, moduleId, x, y, rot });
  }
  const d = readVariants(byCellIndex[0]!)?.depth;
  const depth =
    typeof d === 'string' && d.trim() !== '' ? d
    : typeof d === 'number' && Number.isFinite(d) ? String(d)
    : '24';
  return orderSofaCellsLeftToRight(wrapped, depth)
    .map((w) => (w as (typeof wrapped)[number]).row);
};

export function groupSoLinesForDisplay<T extends RawSoDisplayLine>(
  lines: T[],
): SoDisplayGroup<T>[] {
  const byKey = new Map<string, T[]>();
  for (const line of lines) {
    const key = readBuildKey(line);
    if (!key) continue;
    const arr = byKey.get(key) ?? [];
    arr.push(line);
    byKey.set(key, arr);
  }

  const out: SoDisplayGroup<T>[] = [];
  const folded = new Set<T>();
  for (const line of lines) {
    if (folded.has(line)) continue;
    const key = readBuildKey(line);
    const group = key ? byKey.get(key) : null;

    const models = group?.map((l) => modelTokenOf(l.item_code)) ?? [];
    const model = models[0] ?? null;
    const foldable =
      !!group && group.length > 1 &&
      group.every((l) => Number(l.qty ?? 0) === 1) &&
      !!model && models.every((m) => m === model);

    if (!foldable || !group) {
      out.push({ kind: 'single', lines: [line] });
      continue;
    }

    const ordered = orderSofaGroupLines(group);
    for (const l of ordered) folded.add(l);
    const lead = ordered[0]!;
    out.push({
      kind: 'sofa-build',
      lines: ordered,
      display: {
        itemCode: model!,
        description: `SOFA ${model!}`,
        composition: compositionOf(ordered),
        description2: lead.description2 ?? null,
        qty: 1,
        unitPriceSen: ordered.reduce((s, l) => s + Number(l.unit_price_sen ?? 0), 0),
        discountSen: ordered.reduce((s, l) => s + Number(l.discount_sen ?? 0), 0),
        totalSen: ordered.reduce((s, l) => s + Number(l.total_sen ?? 0), 0),
        remark: ordered.find((l) => typeof l.remark === 'string' && l.remark.trim() !== '')?.remark ?? null,
      },
    });
  }
  return out;
}

const readLineNo = (line: unknown): number | null => {
  const v = (line as { line_no?: unknown } | null | undefined)?.line_no;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

export const sortLinesByStoredLineNo = <T>(lines: readonly T[]): T[] =>
  lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => {
      const x = readLineNo(a.l);
      const y = readLineNo(b.l);
      if (x === null && y === null) return a.i - b.i;
      if (x === null) return -1;
      if (y === null) return 1;
      return (x - y) || (a.i - b.i);
    })
    .map((e) => e.l);

export const soLineGroupRank = (itemGroup: string | null | undefined): number => {
  const g = (itemGroup ?? '').toLowerCase();
  if (g.includes('sofa') || g.includes('mattress')) return 0;
  if (g.includes('bedframe')) return 1;
  if (g.includes('accessor')) return 2;
  if (g.includes('service')) return 4;
  return 3;
};

export const sortSoLinesByGroupRank = <T>(
  lines: readonly T[],
  groupOf: (line: T) => string | null | undefined,
): T[] =>
  lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) =>
      (soLineGroupRank(groupOf(a.l)) - soLineGroupRank(groupOf(b.l))) || (a.i - b.i))
    .map((e) => e.l);

export const orderSofaModuleRowsWithinBuilds = <T extends RawSoDisplayLine>(lines: T[]): T[] => {
  const byKey = new Map<string, number[]>();
  lines.forEach((l, i) => {
    const key = readBuildKey(l);
    if (!key) return;
    const arr = byKey.get(key) ?? [];
    arr.push(i);
    byKey.set(key, arr);
  });
  const out = [...lines];
  for (const positions of byKey.values()) {
    if (positions.length <= 1) continue;
    const ordered = orderSofaGroupLines(positions.map((i) => lines[i]!));
    positions.forEach((pos, k) => { out[pos] = ordered[k]!; });
  }
  return out;
};

export interface SoPwpCodeRow {
  code: string;
  status: string;
  trigger_item_code?: string | null;
  redeemed_doc_no?: string | null;
  cart_line_key?: string | null;
}

export interface SoPwpNote {
  tone: 'used' | 'unused';
  text: string;
}

export function pwpRewardNote(variants: unknown): SoPwpNote | null {
  const v = variants && typeof variants === 'object' && !Array.isArray(variants)
    ? (variants as Record<string, unknown>)
    : null;
  if (v?.pwp !== true) return null;
  const code = typeof v.pwpCode === 'string' && v.pwpCode.trim() !== '' ? v.pwpCode : null;
  const label = typeof v.pwpTriggerLabel === 'string' && v.pwpTriggerLabel.trim() !== ''
    ? v.pwpTriggerLabel
    : null;
  const parts = ['PWP price'];
  if (code) parts.push(`PWP: ${code}`);
  if (label) parts.push(`redeemed with ${label}`);
  return { tone: 'used', text: parts.join(' · ') };
}

const pwpTriggerNoteOf = (cd: SoPwpCodeRow): SoPwpNote => {
  if (cd.status === 'USED') return { tone: 'used', text: `PWP: ${cd.code}` };
  if (cd.status === 'VOID') {
    return { tone: 'unused', text: `PWP voucher issued: ${cd.code} · voided (order cancelled)` };
  }
  return { tone: 'unused', text: `PWP voucher issued: ${cd.code} · not redeemed yet` };
};

export function pwpTriggerNotes(
  itemCodes: string[],
  codes: SoPwpCodeRow[] | null | undefined,
): SoPwpNote[] {
  if (!codes || codes.length === 0) return [];
  const mine = codes.filter(
    (cd) => !!cd.trigger_item_code && itemCodes.includes(cd.trigger_item_code),
  );
  return mine.map(pwpTriggerNoteOf);
}

export function allocatePwpTriggerNotes(
  lineItemCodes: string[][],
  codes: SoPwpCodeRow[] | null | undefined,
): SoPwpNote[][] {
  const out: SoPwpNote[][] = lineItemCodes.map(() => []);
  if (!codes || codes.length === 0) return out;

  const batches = new Map<string, { trigger: string; rows: SoPwpCodeRow[] }>();
  for (const cd of codes) {
    const trigger = cd.trigger_item_code ?? '';
    if (!trigger) continue;
    const key = `${trigger}␟${cd.cart_line_key ?? ''}`;
    const batch = batches.get(key) ?? { trigger, rows: [] };
    batch.rows.push(cd);
    batches.set(key, batch);
  }

  const nextOrdinal = new Map<string, number>();
  for (const { trigger, rows } of batches.values()) {
    const matching: number[] = [];
    lineItemCodes.forEach((codesOfLine, i) => {
      if (codesOfLine.includes(trigger)) matching.push(i);
    });
    if (matching.length === 0) {
      if (out.length > 0) out[0]!.push(...rows.map(pwpTriggerNoteOf));
      continue;
    }
    const ord = nextOrdinal.get(trigger) ?? 0;
    nextOrdinal.set(trigger, ord + 1);
    const lineIdx = matching[Math.min(ord, matching.length - 1)]!;
    out[lineIdx]!.push(...rows.map(pwpTriggerNoteOf));
  }
  return out;
}
