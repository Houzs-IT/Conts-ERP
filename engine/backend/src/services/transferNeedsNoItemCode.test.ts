import { describe, expect, test } from 'vitest';
import { composeDetails, ItemCodeError, composeSoToPo } from './autocount-writeback';
import { buildAcItemIndex } from './autocount-item-code';

const INDEX = buildAcItemIndex([
  'HOK-1007 (K)\tCODY-(K)\tBEDFRAME\t400-O002',
  'NB-KHJ57(K)\tCODY-(K)\tBEDFRAME\t400-N002',
].join('\n'));

const line = () => ({
  item_code: 'CODY-(K)',
  description: 'CODY KING',
  qty: 1,
  unit_price_sen: 100_00,
  location: 'KL',
} as never);

describe('an ambiguous item code refuses a CREATE and not a TRANSFER', () => {
  const opts = { supplierCode: '400-H003', itemIndex: INDEX, requireLocation: true };

  test('the create is still refused — there the ItemCode really is sent', () => {
    expect(() => composeDetails([line()], opts)).toThrow(ItemCodeError);
  });

  test('the transfer composes, and keeps the line', () => {
    const { details, collapsed } = composeDetails([line()], { ...opts, forTransfer: true });
    expect(details).toHaveLength(1);
    expect(collapsed).toHaveLength(1);
  });

  test('and what actually goes out carries no ItemCode at all', () => {
    const { details } = composeDetails([line()], { ...opts, forTransfer: true });
    const master = { DocNo: 'HC-PO-1', CreditorCode: '400-H003' } as never;
    const sent = composeSoToPo(master, [913445], details);
    expect(sent.Details).toHaveLength(1);
    expect(Object.keys(sent.Details[0]).sort())
      .toEqual(['DeliveryDate', 'DtlKey', 'Location', 'Qty', 'UnitPrice'].filter((k) => k in sent.Details[0]).sort());
    expect(sent.Details[0]).not.toHaveProperty('ItemCode');
  });
});

describe('the enqueue decides the shape BEFORE it composes', () => {
  test('readPoEnqueueShape is read above composeDetails', async () => {
    const src: string = (await import('../scm/lib/autocount-outbox.ts?raw')).default;
    const body = src.replace(/\/\*[\s\S]*?\*\//g, '');
    const shapeAt = body.indexOf('readPoEnqueueShape(sb, opts.poId)');
    const composeAt = body.indexOf('composeDetails(lines, { supplierCode: header.creditor_code');
    expect(shapeAt, 'readPoEnqueueShape not found').toBeGreaterThan(-1);
    expect(composeAt, 'composeDetails not found').toBeGreaterThan(-1);
    expect(shapeAt).toBeLessThan(composeAt);
  });
});
