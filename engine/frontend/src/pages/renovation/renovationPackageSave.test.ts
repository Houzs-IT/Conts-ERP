import { describe, expect, it } from 'vitest';
import type { DocLine, DocSection } from '../../lib/renovation/api';
import { packageSectionsToSave, savableSections } from './renovationPackageSave';

const line = (over: Partial<DocLine>): DocLine => ({
  kind: 'ITEM', room: '', itemCode: 'SKU-1', description: 'Tile', qty: 2, measure: null, measureUom: null, uom: null, unitPriceSen: 5000, listPriceSen: null,
  discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: null, supplierId: null, unitCostSen: 0, stageCode: null,
  pageBreakBefore: false, remark: 'matt', variants: { colour: 'grey' }, processingAfterDays: 3, ...over,
}) as DocLine;
const section = (heading: string, lines: DocLine[]): DocSection => ({ heading, bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines });

describe('package sections to save', () => {
  const sections = [section('Kitchen', [line({}), line({ itemCode: 'SKU-2' })]), section('Bath', [line({ itemCode: 'SKU-3', kind: 'CHILD' })])];
  const allTicked = { '0_0': true, '0_1': true, '1_0': true };

  it('keeps areas, qty, remark, options and SLA days for a package', () => {
    const saved = packageSectionsToSave(sections, allTicked, 'PACKAGE');
    expect(saved.map((s) => s.heading)).toEqual(['Kitchen', 'Bath']);
    expect(saved[0].lines[0]).toMatchObject({ qty: 2, remark: 'matt', variants: { colour: 'grey' }, processingAfterDays: 3 });
    expect(saved[1].lines[0].kind).toBe('ITEM');
  });

  it('merges a kit into one unnamed section and drops unticked lines', () => {
    const saved = packageSectionsToSave(sections, { '0_0': true, '1_0': true }, 'KIT');
    expect(saved).toHaveLength(1);
    expect(saved[0].heading).toBe('');
    expect(saved[0].lines.map((l) => l.itemCode)).toEqual(['SKU-1', 'SKU-3']);
  });

  it('returns nothing when no line is ticked, even for a kit', () => {
    expect(packageSectionsToSave(sections, {}, 'KIT')).toEqual([]);
  });

  it('filters omitted, cancelled and codeless lines but tolerates quotation lines without those flags', () => {
    const kept = savableSections([section('A', [line({}), line({ omittedByVoId: 'vo1' }), line({ soItemCancelled: true }), line({ itemCode: null }), line({ kind: 'TEXT' as DocLine['kind'] })])]);
    expect(kept[0].lines).toHaveLength(1);
  });
});
