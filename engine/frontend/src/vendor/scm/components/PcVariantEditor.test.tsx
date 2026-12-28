import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MaintenanceConfig } from '../lib/mfg-products-queries';

vi.mock('../lib/mfg-products-queries', () => {
  const HB = {
    id: 'HB_FULL', code: 'HB_FULL', label: 'HB Fully Cover', soDescription: 'HB Fully Cover',
    categories: ['BEDFRAME'], sellingPriceSen: 0, costPriceSen: 0, optionGroups: [], active: true, sortOrder: 0,
  };
  return {
    useSpecialAddons: () => ({ data: [HB] }),
    useModelAllowedOptionsByCode: () => ({ data: null }),
  };
});

import { PcVariantEditor } from './PcVariantEditor';

const MAINT = { gaps: [], divanHeights: [], legHeights: [], sofaSizes: [], sofaLegHeights: [] } as unknown as MaintenanceConfig;

afterEach(cleanup);

const openBlock = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /Special Orders/i }));

describe('PcVariantEditor — unified Special Orders (consignment)', () => {
  it('shows the human label, not the raw code', () => {
    render(<PcVariantEditor category="bedframe" variants={{ specials: ['HB_FULL'] }} onChange={() => {}} fabrics={[]} maint={MAINT} />);
    expect(screen.getByText('HB Fully Cover')).toBeTruthy();
    expect(screen.queryByText('HB_FULL')).toBeNull();
  });

  it('reads variants.specials (array) back as a checked pick', () => {
    render(<PcVariantEditor category="bedframe" variants={{ specials: ['HB_FULL'] }} onChange={() => {}} fabrics={[]} maint={MAINT} />);
    expect((screen.getByRole('checkbox', { name: /HB Fully Cover/i }) as HTMLInputElement).checked).toBe(true);
  });

  it('writes the canonical variants.specials ARRAY on toggle, never the singular key', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<PcVariantEditor category="bedframe" variants={{}} onChange={onChange} fabrics={[]} maint={MAINT} />);
    await openBlock(user);
    await user.click(screen.getByRole('checkbox', { name: /HB Fully Cover/i }));
    expect(onChange).toHaveBeenCalledWith('specials', ['HB_FULL']);
    expect(onChange).toHaveBeenCalledWith('specialLabels', ['HB Fully Cover']);
    expect(onChange).not.toHaveBeenCalledWith('special', expect.anything());
  });

  it('carries the Custom / other free text through onChange.extraAddonNote', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<PcVariantEditor category="bedframe" variants={{}} onChange={onChange} fabrics={[]} maint={MAINT} />);
    await openBlock(user);
    await user.click(screen.getByRole('button', { name: /Custom \/ other/i }));
    await user.type(screen.getByPlaceholderText(/Describe the special order/i), 'X');
    expect(onChange).toHaveBeenCalledWith('extraAddonNote', 'X');
  });

  it('source-linked line is read-only until Override (carry-through, not re-entry)', async () => {
    const user = userEvent.setup();
    render(
      <PcVariantEditor
        category="bedframe"
        variants={{ specials: ['HB_FULL'] }}
        onChange={() => {}}
        fabrics={[]}
        maint={MAINT}
        sourceLinked
        sourceLabel="Purchase Consignment Order"
      />,
    );
    expect((screen.getByRole('checkbox', { name: /HB Fully Cover/i }) as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: /Override/i }));
    expect((screen.getByRole('checkbox', { name: /HB Fully Cover/i }) as HTMLInputElement).disabled).toBe(false);
  });
});
