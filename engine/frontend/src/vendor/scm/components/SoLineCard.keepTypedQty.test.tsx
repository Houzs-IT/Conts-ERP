/* Experience walk W1-17: on New quotation, qty 2.5 on a PCS item silently became 2 (a pop-up said "Whole numbers
 * only", long, while still typing). The owner's rule (26 Dec 2026): what was typed stands. With keepTypedQty (the SO /
 * quotation form) the box keeps 2.5, says "PCS items take whole numbers." under it, and the form's save waits. */
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { wholeQtyProblems, wholeQtyWords } from '../lib/so-line-measure';

vi.mock('../lib/mfg-products-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/mfg-products-queries')>()),
  useMfgProducts: () => ({ data: [], isSuccess: true, isFetching: false }),
  useMfgProductSearch: () => ({ data: { products: [], more: false }, isSuccess: true, isFetching: false, isPlaceholderData: false }),
  useMaintenanceConfig: () => ({ data: undefined }),
  useSpecialAddons: () => ({ data: [] }),
  useModelAllowedOptionsByCode: () => ({ data: null }),
  useSkuCategoryByCode: () => ({ data: 'SOFA' }),
  useSkuPhotoThumbByCode: () => ({ data: null }),
  useSkuUomByCode: () => ({ data: null }),
}));
vi.mock('../lib/fabric-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/fabric-queries')>()),
  useFabricTrackingsLite: () => ({ data: [] }),
  useFabricColoursSearch: () => ({ data: [], isFetching: false }),
}));
vi.mock('../lib/queries', async (orig) => ({
  ...(await orig<typeof import('../lib/queries')>()),
  useFabricLibrary: () => ({ data: [] }),
}));
vi.mock('../lib/sales-order-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/sales-order-queries')>()),
  useUploadSoItemPhoto: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteSoItemPhoto: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => ({ staff: { id: 1, role: 'admin' } }),
}));
const notify = vi.fn();
vi.mock('./NotifyDialog', () => ({ useNotify: () => notify }));

const { SoLineCard } = await import('./SoLineCard');
type Draft = Parameters<typeof SoLineCard>[0]['draft'];

const pouf: Draft = {
  itemCode: 'OMNI POUF 3724', itemGroup: 'others', description: 'OMNI POUF 3724', uom: 'PCS',
  qty: 1, unitPriceSen: 25_000, discountSen: 0, unitCostSen: 0, remark: '', variants: {},
  lineDeliveryDate: null,
};

const seen: Draft[] = [];
function Harness({ keep }: { keep: boolean }) {
  const [draft, setDraft] = useState(pouf);
  return (
    <SoLineCard index={0} draft={draft} onChange={(patch) => setDraft((d) => { const next = { ...d, ...patch }; seen.push(next); return next; })}
      onRemove={() => {}} canRemove isEditing variantsRequired={false} seedSofaLegDefault={false} keepTypedQty={keep} />
  );
}

afterEach(() => { cleanup(); notify.mockReset(); seen.length = 0; });

const qtyBox = () => screen.getByLabelText('Qty for line 1') as HTMLInputElement;
const type = (value: string) => { fireEvent.focus(qtyBox()); fireEvent.change(qtyBox(), { target: { value } }); fireEvent.blur(qtyBox()); };

describe('the qty box on a PCS item', () => {
  it('keeps 2.5 as typed, red with the reason, no pop-up', () => {
    render(<Harness keep />);
    type('2.5');
    expect(qtyBox().value).toBe('2.5');
    expect(seen.at(-1)?.qty).toBe(2.5);
    expect(screen.getByRole('alert').textContent).toBe('PCS items take whole numbers.');
    expect(notify).not.toHaveBeenCalled();
    type('3');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('without keepTypedQty (other screens) it still drops the decimal and says so, as before', () => {
    render(<Harness keep={false} />);
    type('2.5');
    expect(seen.at(-1)?.qty).toBe(2);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Whole numbers only' }));
  });

  it('the form names every such line as a reason to wait; a measured unit takes decimals', () => {
    const lines = [{ itemCode: 'OMNI POUF 3724', uom: 'PCS', qty: 2.5 }, { itemCode: 'RN-CURTAIN', uom: 'FT', qty: 20.5 }, { itemCode: '', uom: 'PCS', qty: 1.5 }];
    expect(wholeQtyProblems(lines, (l) => l.uom === 'FT').map((p) => p.message)).toEqual(['Line 1 (OMNI POUF 3724): PCS items take whole numbers.']);
    expect(wholeQtyWords('')).toBe('UNIT items take whole numbers.');
  });
});

describe('the remarks box', () => {
  it('grows with the whole remark, line breaks included', () => {
    const remark = 'Matt white, soft close hinges\nSink cut-out 200 mm to the left';
    render(
      <SoLineCard index={0} draft={{ ...pouf, remark }} onChange={() => {}}
        onRemove={() => {}} canRemove isEditing variantsRequired={false} seedSofaLegDefault={false} />,
    );
    const remarkBox = screen.getByPlaceholderText<HTMLTextAreaElement>('Type remarks…');
    expect(remarkBox.value).toBe(remark);
    expect(remarkBox.nextElementSibling?.getAttribute('data-text')).toBe(remark);
  });
});

describe('the qty box with a long unit', () => {
  it('shows PANELSET beside 120.5 on a line that takes decimals', () => {
    render(
      <SoLineCard index={0} draft={{ ...pouf, uom: 'PANELSET', qty: 120.5 }} onChange={() => {}}
        onRemove={() => {}} canRemove isEditing variantsRequired={false} seedSofaLegDefault={false} keepTypedQty decimalQty />,
    );
    expect(qtyBox().value).toBe('120.5');
    expect(screen.getByTitle('PANELSET').textContent).toBe('PANELSET');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
