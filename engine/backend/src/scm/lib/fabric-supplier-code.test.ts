import { expect, test } from 'vitest';
import { fakeSb } from './fake-postgrest';
import { enrichLinesWithFabricSupplierCode } from './fabric-supplier-code';

const read = async (variants: Record<string, unknown>, missing: Record<string, string[]> = {}) => {
  const sb = fakeSb({ fabric_trackings: [
    { company_id: 1, fabric_code: 'EZ-002', supplier_code: 'M2402-4' },
    { company_id: 1, fabric_code: 'EZ-011', supplier_code: null },
    { company_id: 1, fabric_code: 'EZ-012', supplier_code: 'M2402-9' },
  ] }, missing);
  const line = { variants };
  await enrichLinesWithFabricSupplierCode(sb as unknown as Parameters<typeof enrichLinesWithFabricSupplierCode>[0], { get: () => 1 } as unknown as Parameters<typeof enrichLinesWithFabricSupplierCode>[1], [line]);
  return line.variants.fabricSupplierCode;
};

test('a changed fabric drops the supplier code saved for the old one', async () => {
  expect(await read({ fabricCode: 'EZ-011', fabricSupplierCode: 'M2402-4' })).toBeUndefined();
  expect(await read({ fabricCode: 'EZ-012', fabricSupplierCode: 'M2402-4' })).toBe('M2402-9');
  expect(await read({ fabricCode: 'EZ-002' })).toBe('M2402-4');
});

test('when the fabric list cannot be read, the line keeps what it had', async () => {
  expect(await read({ fabricCode: 'EZ-002', fabricSupplierCode: 'M2402-4' }, { fabric_trackings: ['supplier_code'] })).toBe('M2402-4');
});
