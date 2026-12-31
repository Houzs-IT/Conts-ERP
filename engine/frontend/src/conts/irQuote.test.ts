import { describe, expect, it } from 'vitest';
import { emptySoLine } from '../vendor/scm/components/SoLineCard';
import type { ProjectShared } from '../pages/projects/renovation/customerPropertyModel';
import { keepQuotedPrice, layoutFromQuote, projectOfQuote, projectSearchOf, seedFromIrQuote, shareDiscount, unmatchedProblems, type IrQuote } from './irQuote';

const line = { code: 'SOFA-1', quotedCode: 'SOFA-1', name: 'Sofa', description: 'Grey', qty: 2, uom: 'UNIT', unitPriceSen: 100_00, itemGroup: 'sofa', matched: true, source: 'conts' };
const quote: IrQuote = {
  quoteRef: 'Q1', salesperson: 'Ada', quoteDate: '2026-12-23',
  customer: { name: 'Lim', phone: '0123', email: '', building: 'Vista', unitNo: 'A-1', address: '', propertyType: 'condominium', builtUpSqft: '900' },
  rooms: [{ name: 'Living', lines: [line, { ...line, code: '', name: 'Web lamp', qty: 1, unitPriceSen: 33_33, matched: false, source: 'b2b' }] }],
  discountSen: 10_00, totalSen: 223_33, note: '',
};
let n = 0;
const seed = () => seedFromIrQuote(quote, () => ({ ...emptySoLine(), rid: `r${n++}` }), ['Condominium']);

const layout = (label: string, bedrooms: number, bathrooms: number, active = true) => ({ id: bedrooms * 10 + bathrooms, label, bedrooms, bathrooms, sort_order: 0, active });
const layouts = [layout('Studio', 0, 1), layout('2 bed 2 bath', 2, 2), layout('3R 2B', 3, 2)];
const project = (over: object) => ({ id: 1, code: 'P-1', name: 'Vista A-1', customerName: '', building: '', unitNo: '', ...over }) as unknown as ProjectShared;

describe('the layout and the project an IR CRM quotation names', () => {
  it('finds the layout by its name, then by its rooms, and keeps any other as a typed one', () => {
    expect(layoutFromQuote('studio', layouts)).toEqual({ layoutLabel: 'Studio', bedrooms: '0', bathrooms: '1' });
    expect(layoutFromQuote('3 bed 2 bath', layouts)).toEqual({ layoutLabel: '3R 2B', bedrooms: '3', bathrooms: '2' });
    expect(layoutFromQuote('6 bed 5 bath', layouts)).toEqual({ layoutLabel: '6 bed 5 bath', bedrooms: '6', bathrooms: '5' });
    expect(layoutFromQuote('Others', layouts)).toEqual({ layoutLabel: 'Others', bedrooms: '', bathrooms: '' });
    expect(layoutFromQuote(undefined, layouts)).toEqual({ layoutLabel: '', bedrooms: '', bathrooms: '' });
  });
  it('picks a project only when one fits, and never another customer\'s or unit\'s', () => {
    const q = { ...quote, customer: { ...quote.customer, project: 'vista a-1' } };
    expect(projectOfQuote(q, [project({}), project({ id: 2, name: 'Vista B-2' })])?.id).toBe(1);
    expect(projectOfQuote(q, [project({}), project({ id: 2 })])).toBeNull();
    expect(projectOfQuote(q, [project({ customerName: 'Tan' })])).toBeNull();
    expect(projectOfQuote(q, [project({ unitNo: 'B-2' })])).toBeNull();
    expect(projectOfQuote(quote, [project({ name: 'Job 7', building: 'VISTA', unitNo: 'a-1', customerName: 'lim' })])?.id).toBe(1);
    expect(projectOfQuote(quote, [project({ name: 'Job 7', building: 'Vista' })])).toBeNull();
    expect([projectSearchOf(q), projectSearchOf(quote)]).toEqual(['vista a-1', 'Vista']);
  });
});

describe('an IR CRM quotation on New Sales Order', () => {
  it('shares the discount to the exact sen', () => {
    for (const [gross, d] of [[[100, 100, 100], 100], [[1, 999, 7], 333], [[0, 50], 50]] as const) {
      const got = shareDiscount(gross, d);
      expect(got.reduce((a, b) => a + b, 0)).toBe(d);
      got.forEach((x, i) => { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(gross[i]!); });
    }
    expect(shareDiscount([5], 0)).toEqual([0]);
  });
  it('comes to the quoted total, with the customer and rooms filled', () => {
    const s = seed();
    expect(s.lines.reduce((a, l) => a + Math.round(l.qty * l.unitPriceSen) - l.discountSen, 0)).toBe(quote.totalSen);
    expect(s.rooms).toEqual(['Living']);
    expect(s.block).toMatchObject({ customerName: 'Lim', address1: 'A-1, Vista', propertyType: 'Condominium' });
    expect(s.note).toContain('by Ada on 2026-12-23');
  });
  it('stops the save while an item has no product, and keeps its quoted price once picked', () => {
    const s = seed();
    expect(unmatchedProblems(s.lines, s.unmatched)[0]?.message).toContain('Web lamp');
    const lamp = s.lines[1]!;
    const patch = keepQuotedPrice(lamp, { itemCode: 'LAMP-9', unitPriceSen: 99_00 }, s.unmatched);
    expect(patch.unitPriceSen).toBe(33_33);
    expect(unmatchedProblems([s.lines[0]!, { ...lamp, ...patch }], s.unmatched)).toEqual([]);
    // Once picked, a price the person types is theirs.
    expect(keepQuotedPrice({ ...lamp, itemCode: 'LAMP-9' }, { unitPriceSen: 50_00 }, s.unmatched).unitPriceSen).toBe(50_00);
  });
});
