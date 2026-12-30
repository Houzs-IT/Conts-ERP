import { describe, expect, test } from 'vitest';
import type { DocLine, DocSection } from '../../lib/renovation/api';
import { marksAfterRoomChange, newPageFor, sectionsFromForm, seedQuoteForm } from './renovationQuotationForm';

const line = (p: Partial<DocLine> = {}): DocLine => ({
  kind: 'ITEM', room: '', itemCode: 'RN-PAINT', description: 'Dulux Pentalite', qty: 1, measure: null, measureUom: null, uom: 'UNIT', unitPriceSen: 1000, listPriceSen: null,
  discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: null, unitCostSen: 0, stageCode: null,
  pageBreakBefore: false, remark: '', variants: {}, ...p,
});
const section = (heading: string, lines: DocLine[], p: Partial<DocSection> = {}): DocSection => ({ heading, bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines, ...p });

let n = 0;
const seed = (sections: DocSection[]) => seedQuoteForm(sections, () => `r${(n += 1)}`);
const flags = (sections: DocSection[]) => sections.map((s) => s.pageBreakBefore);

describe('the New page mark on a room of the quotation', () => {
  test('a room marked New page saves its section on a new page', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()])]);
    expect(flags(sectionsFromForm(s.rooms, s.lines, s.lineRoom, s.sources, { PAINTING: true }))).toEqual([false, true]);
  });

  test('turning New page off wins over the flag saved before', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()], { pageBreakBefore: true })]);
    expect(flags(sectionsFromForm(s.rooms, s.lines, s.lineRoom, s.sources, { PAINTING: false }))).toEqual([false, false]);
  });

  test('with no mark, the flag saved before stays', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()], { pageBreakBefore: true })]);
    expect(flags(sectionsFromForm(s.rooms, s.lines, s.lineRoom, s.sources))).toEqual([false, true]);
  });
});

describe('the New page box shows the flag the save will use', () => {
  test('a room saved on a new page shows the box ticked before any click', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()], { pageBreakBefore: true })]);
    expect(newPageFor('PAINTING', {}, s.sources)).toBe(true);
    expect(newPageFor('LIVING', {}, s.sources)).toBe(false);
  });

  test('a room named like an object property is not on a new page', () => {
    expect(flags(sectionsFromForm(['toString'], [], {}, seed([]).sources))).toEqual([false]);
  });

  test('a room renamed keeps its mark under the new name, a removed room is marked off', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()])]);
    expect(marksAfterRoomChange({ PAINTING: true, LIVING: false }, ['LIVING', 'WALL'], s.sources, { from: 'PAINTING', to: 'WALL', on: true }))
      .toEqual({ PAINTING: false, LIVING: false, WALL: true });
    expect(marksAfterRoomChange({ PAINTING: true }, ['LIVING'], s.sources)).toEqual({ PAINTING: false });
  });

  test('a room deleted then added again under the same name is not marked from its saved flag', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()], { pageBreakBefore: true })]);
    const afterDelete = marksAfterRoomChange({ PAINTING: false }, ['LIVING'], s.sources);
    expect(newPageFor('PAINTING', afterDelete, s.sources)).toBe(false);
  });

  test('a room renamed away and a new room taking its old name is not marked from the saved flag', () => {
    const s = seed([section('LIVING', [line()]), section('PAINTING', [line()], { pageBreakBefore: true })]);
    const afterRename = marksAfterRoomChange({}, ['LIVING', 'WALL'], s.sources, { from: 'PAINTING', to: 'WALL', on: true });
    expect(newPageFor('PAINTING', afterRename, s.sources)).toBe(false);
    expect(newPageFor('WALL', afterRename, s.sources)).toBe(true);
  });
});
