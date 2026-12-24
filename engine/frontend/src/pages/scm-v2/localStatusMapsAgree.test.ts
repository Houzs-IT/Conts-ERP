import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { statusLabel, statusVocabulary, withStatusLabels, type StatusDocType } from '../../vendor/scm/lib/status-pill';

const findSrc = (): string => {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    const candidate = resolve(dir, 'frontend/src');
    if (existsSync(candidate)) return candidate;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`frontend/src not found above ${process.cwd()} — this test must never pass on an empty read`);
};
const SRC = findSrc();

const PAGES: ReadonlyArray<readonly [rel: string, docType: StatusDocType]> = [
  ['pages/scm-v2/PurchaseOrdersListV2.tsx', 'po'],
  ['pages/scm-v2/PurchaseOrderDetailV2.tsx', 'po'],
  ['pages/scm-v2/PurchaseInvoicesListV2.tsx', 'pi'],
  ['pages/scm-v2/PurchaseInvoiceDetailV2.tsx', 'pi'],
  ['pages/scm-v2/SalesInvoicesListV2.tsx', 'si'],
  ['pages/scm-v2/SalesInvoiceDetailV2.tsx', 'si'],
  ['pages/scm-v2/soDetailParts.tsx', 'so'],
  ['pages/scm-v2/so-list-status.ts', 'so'],
  ['pages/scm-v2/do-list-status.ts', 'do'],
  ['pages/scm-v2/DeliveryReturnsListV2.tsx', 'dr'],
  ['pages/scm-v2/DeliveryReturnDetailV2.tsx', 'dr'],
];

const COLLAPSED_WORDS: ReadonlyArray<readonly [docType: StatusDocType, status: string, word: string]> = [
  ['grn', 'DRAFT', 'Draft'],
  ['grn', 'POSTED', 'Submitted'],
  ['grn', 'CLOSED', 'Closed'],
  ['grn', 'CANCELLED', 'Cancelled'],
  ['grn', 'ON_HOLD', 'On Hold'],
  ['pr', 'DRAFT', 'Draft'],
  ['pr', 'POSTED', 'Confirmed'],
  ['pr', 'COMPLETED', 'Completed'],
  ['pr', 'CANCELLED', 'Cancelled'],
  ['stockTake', 'OPEN', 'Open'],
  ['stockTake', 'POSTED', 'Confirmed'],
  ['stockTake', 'CANCELLED', 'Cancelled'],
  ['stockTransfer', 'POSTED', 'Confirmed'],
  ['stockTransfer', 'CANCELLED', 'Cancelled'],
];

const DELIBERATE = new Map<string, string>([
  ['pages/scm-v2/do-list-status.ts::SIGNED',
   'OWNER RULING 2026-08-21: SIGNED is merged into DELIVERED and gets no tab of '
   + 'its own, so the LIST says Delivered. The pill still says Signed because the '
   + 'document really is at that stored value. The file says so in its own header.'],
  ['pages/scm-v2/DeliveryReturnDetailV2.tsx::INSPECTED',
   'A NEXT-STEP vocabulary, not a status pill: this map carries a `blurb` beside '
   + 'each label and reads "Awaiting inspection" / "Ready to refund" / "Refunded" — '
   + 'it tells the operator what to DO, which is a different register from naming '
   + 'the state.'],
  ['pages/scm-v2/DeliveryReturnDetailV2.tsx::CANCELLED',
   'Same next-step vocabulary — "Closed" is what the hero strip says when the '
   + 'return is over, beside its blurb. Not the status pill.'],
]);

type Entry = { status: string; label: string };

const parseLocalMap = (source: string): Entry[] => {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const out: Entry[] = [];
  const re = /(^|[\s{,])([A-Za-z_][A-Za-z0-9_]*)\s*:\s*\{[^{}]*?label:\s*["'`]([^"'`]+)["'`][^{}]*?\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push({ status: m[2], label: m[3] });
  return out;
};

const read = (rel: string): string => {
  const p = resolve(SRC, rel);
  if (!existsSync(p)) throw new Error(`${rel} is gone — update this list rather than deleting the case`);
  return readFileSync(p, 'utf8');
};

describe('the scan is reading real maps', () => {
  it('finds status entries in every page listed', () => {
    const empty = PAGES.filter(([rel]) => parseLocalMap(read(rel)).length === 0).map(([rel]) => rel);
    expect(empty, 'these pages no longer declare a local map — remove them from PAGES').toEqual([]);
  });

  it('the canonical vocabularies are non-empty, so a comparison means something', () => {
    for (const docType of new Set(PAGES.map(([, d]) => d))) {
      expect(statusVocabulary(docType).length, docType).toBeGreaterThan(1);
    }
  });
});

describe('the six collapsed pages still read the words they read before', () => {
  it('every pinned word is what status-pill.ts answers today', () => {
    const moved = COLLAPSED_WORDS
      .filter(([docType, status, word]) => statusLabel(docType, status) !== word)
      .map(([docType, status, word]) => `${docType}.${status}: was "${word}", status-pill.ts now says "${statusLabel(docType, status)}"`);
    expect(moved).toEqual([]);
  });

  it('no collapsed page declares a status map any more — the collapse cannot silently revert', () => {
    const COLLAPSED = [
      'pages/scm-v2/GoodsReceivedListV2.tsx',
      'pages/scm-v2/GoodsReceivedDetailV2.tsx',
      'pages/scm-v2/PurchaseReturnsListV2.tsx',
      'pages/scm-v2/PurchaseReturnDetailV2.tsx',
      'pages/scm-v2/StockTakesListV2.tsx',
      'pages/scm-v2/StockTransfersListV2.tsx',
    ];
    const relapsed = COLLAPSED.filter((rel) => parseLocalMap(read(rel)).length > 0);
    expect(relapsed, 'these declare a local label again — put them back in PAGES or undo the relapse').toEqual([]);
  });
});

describe('withStatusLabels — how a collapsed page gets its word', () => {
  const own = {
    POSTED: { tone: 'success', bucket: 'posted' },
    DRAFT: { tone: 'warning', bucket: 'draft' },
  } as const;
  const withLabels = withStatusLabels('grn', own);

  it('attaches exactly the canonical label, keyed by the stored status', () => {
    expect(withLabels.POSTED.label).toBe(statusLabel('grn', 'POSTED'));
    expect(withLabels.DRAFT.label).toBe(statusLabel('grn', 'DRAFT'));
  });

  it("keeps everything that is the page's own — the tone and the bucket are untouched", () => {
    expect(withLabels.POSTED).toMatchObject({ tone: 'success', bucket: 'posted' });
    expect(withLabels.DRAFT).toMatchObject({ tone: 'warning', bucket: 'draft' });
  });

  it("adds no status the page did not list, so the page's own fallback still decides an unknown one", () => {
    expect(Object.keys(withLabels).sort()).toEqual(['DRAFT', 'POSTED']);
    expect(withLabels.CANCELLED).toBeUndefined();
  });
});

describe('no page spells a status differently from status-pill.ts', () => {
  const disagreements: string[] = [];
  const deliberate: string[] = [];
  const unknown: string[] = [];

  for (const [rel, docType] of PAGES) {
    for (const e of parseLocalMap(read(rel))) {
      const key = e.status.toUpperCase();
      const vocab = statusVocabulary(docType);
      if (!vocab.includes(key)) { unknown.push(`${rel}: ${e.status} = "${e.label}"`); continue; }
      const canonical = statusLabel(docType, key);
      if (canonical.toLowerCase() === e.label.toLowerCase()) continue;
      if (DELIBERATE.has(`${rel}::${key}`)) { deliberate.push(`${rel}::${key}`); continue; }
      disagreements.push(`${rel}: ${key} reads "${e.label}" here, "${canonical}" in status-pill.ts`);
    }
  }

  it('actually compared something — a scan that matched nothing must not pass', () => {
    const compared = PAGES.reduce((n, [rel, docType]) => n + parseLocalMap(read(rel))
      .filter((e) => statusVocabulary(docType).includes(e.status.toUpperCase())).length, 0);
    expect(compared).toBeGreaterThan(40);
  });

  it('every status a page names matches the canonical label', () => {
    expect(disagreements).toEqual([]);
  });

  it('every recorded DELIBERATE difference is still real — the list cannot rot', () => {
    const stale = [...DELIBERATE.keys()].filter((k) => !deliberate.includes(k));
    expect(stale, 'these no longer differ — delete them from DELIBERATE').toEqual([]);
  });

  it('reports the statuses no canonical vocabulary holds, without failing on them', () => {
    expect(Array.isArray(unknown)).toBe(true);
    if (unknown.length) console.log(`[status-map scan] ${unknown.length} entr(ies) outside the canonical vocabularies (informational)`);
  });
});

const STAGE_MAP_DOC: Record<string, StatusDocType> = {
  'pages/scm-v2/PurchaseOrderDetailV2.tsx': 'po',
  'pages/scm-v2/ProductionOrderDetailV2.tsx': 'production',
  'pages/scm-v2/DeliveryOrderDetailV2.tsx': 'do',
  'pages/scm-v2/DeliveryReturnDetailV2.tsx': 'dr',
  'pages/scm-v2/GoodsReceivedDetailV2.tsx': 'grn',
  'pages/scm-v2/PurchaseInvoiceDetailV2.tsx': 'pi',
  'pages/scm-v2/SalesInvoiceDetailV2.tsx': 'si',
  'pages/scm-v2/PurchaseReturnDetailV2.tsx': 'pr',
};

const parseStageMap = (source: string): Entry[] | null => {
  const text = source.replace(/\r/g, '');
  const m = /const STAGE_LABEL\s*:\s*Record<string,\s*string>\s*=\s*\{([\s\S]*?)\n\};/.exec(text);
  if (!m) return null;
  const body = m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return [...body.matchAll(/([A-Z][A-Z0-9_]*)\s*:\s*["'`]([^"'`]+)["'`]/g)].map((x) => ({ status: x[1], label: x[2] }));
};

const scmV2Files = (): string[] => {
  const dir = resolve(SRC, 'pages/scm-v2');
  return readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => `pages/scm-v2/${f}`);
};

describe('the header badge spells a status the way status-pill.ts does', () => {
  const declaring = scmV2Files().filter((rel) => parseStageMap(read(rel)) !== null);

  it('the shape scan finds real flat stage maps — it cannot pass by matching nothing', () => {
    expect(declaring.length).toBeGreaterThan(0);
    const entries = declaring.reduce((n, rel) => n + (parseStageMap(read(rel)) ?? []).length, 0);
    expect(entries).toBeGreaterThan(10);
  });

  it('every page declaring a flat stage map is one this guard knows the document type of', () => {
    const unclassified = declaring.filter((rel) => !(rel in STAGE_MAP_DOC));
    expect(unclassified, 'add these to STAGE_MAP_DOC with their document type').toEqual([]);
  });

  it('no badge word disagrees with status-pill.ts', () => {
    const wrong: string[] = [];
    for (const rel of declaring) {
      if (!(rel in STAGE_MAP_DOC)) continue;
      const docType = STAGE_MAP_DOC[rel];
      for (const e of parseStageMap(read(rel)) ?? []) {
        if (!statusVocabulary(docType).includes(e.status)) continue;
        const canonical = statusLabel(docType, e.status);
        if (canonical.toLowerCase() !== e.label.toLowerCase()) {
          wrong.push(`${rel}: badge ${e.status} reads "${e.label}", status-pill.ts says "${canonical}"`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

const MOBILE_MODULE_DOC: Record<string, StatusDocType | null> = {
  'delivery-orders-mfg': 'do',
  'sales-invoices': 'si',
  grns: 'grn',
  'mfg-purchase-orders': 'po',
  'purchase-invoices': 'pi',
  'purchase-returns': 'pr',
  'delivery-returns': 'dr',
  'consignment-orders': null,
  'consignment-notes': null,
  'consignment-returns': null,
  'purchase-consignment-orders': null,
  'purchase-consignment-receives': null,
  'purchase-consignment-returns': null,
};

describe('the phone document header reads its word from status-pill.ts', () => {
  const source = read('mobile/MobileModuleDetail.tsx').replace(/\r/g, '');
  const docModules = /const DOC_MODULES: Record<string, DocMap> = \{([\s\S]*?)\n\};/.exec(source);
  const block = docModules ? docModules[1] : '';
  const declared = new Map<string, string>();
  for (const m of block.matchAll(/\n {2}"?([a-z][a-z-]*)"?: \{\n([\s\S]*?)\n {2}\},/g)) {
    const doc = /\bstatusDoc: (null|["']([A-Za-z]+)["']),/.exec(m[2]);
    declared.set(m[1], doc ? doc[1].replace(/["']/g, '') : '<missing>');
  }

  it('the module scan found the document modules — it cannot pass on an empty read', () => {
    expect(declared.size).toBeGreaterThanOrEqual(Object.keys(MOBILE_MODULE_DOC).length);
  });

  it('every document module names the vocabulary this guard expects', () => {
    const got = Object.fromEntries([...declared].filter(([k]) => k in MOBILE_MODULE_DOC));
    const want = Object.fromEntries(Object.entries(MOBILE_MODULE_DOC).map(([k, v]) => [k, v ?? 'null']));
    expect(got).toEqual(want);
  });

  it('no document module on the phone is left unclassified', () => {
    expect([...declared.keys()].filter((k) => !(k in MOBILE_MODULE_DOC))).toEqual([]);
  });
});
