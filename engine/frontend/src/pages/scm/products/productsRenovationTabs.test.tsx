/* The Products page with the Conts renovation switch on: only SKU Master,
   Maintenance, Combo Pricing and Variants; a hidden ?tab lands on the
   renovation SKU Master; the Fabrics maintenance list is gone. */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../../../vendor/scm/lib/mfg-products-queries', async (orig) => ({
  ...(await orig<typeof import('../../../vendor/scm/lib/mfg-products-queries')>()),
  useRenovationSkus: () => ({ data: { products: [], total: 0 }, isLoading: false, error: null }),
  useMaintenanceConfig: () => ({ data: { data: {} }, isLoading: false }),
  useMaintenanceConfigHistory: () => ({ data: [], isLoading: false }),
  useSpecialAddons: () => ({ data: [], isLoading: false }),
}));
vi.mock('../../../vendor/scm/lib/product-models-queries', async (orig) => ({
  ...(await orig<typeof import('../../../vendor/scm/lib/product-models-queries')>()),
  useBrandingPool: () => ({ pool: [], distinct: [] }),
}));
vi.mock('../../../vendor/scm/lib/material-calculation-queries', () => ({
  useMaterialCalculations: () => ({ data: {
    canEdit: true,
    calculations: [{
      id: 'p1', version: 1, workSkuId: 'w1', name: 'Works - Painting', measurements: [{ key: 'wall', label: 'Wall', unit: 'sqft', startsAt: null }],
      formulas: [{ id: 'paint', text: '{Wall} / {SKU covers}', subCategories: [], materialIds: [], wastePercent: 0 }],
    }],
  } }),
  useCalculationChoices: () => ({ data: { works: [{ id: 'w1', code: 'RN-PAINTING', name: 'Works - Painting', isListed: true }], materials: [], subCategories: [] } }),
  useSaveMaterialCalculation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteMaterialCalculation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { Products } from '../Products';
import { NotifyProvider } from '../../../vendor/scm/components/NotifyDialog';
import { ConfirmProvider } from '../../../vendor/scm/components/ConfirmDialog';
import { PromptProvider } from '../../../vendor/scm/components/PromptDialog';

const open = (url: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>
      <NotifyProvider><ConfirmProvider><PromptProvider><MemoryRouter initialEntries={[url]}><Products /></MemoryRouter></PromptProvider></ConfirmProvider></NotifyProvider>
    </QueryClientProvider>,
  );

describe('Products page, Conts renovation catalog', () => {
  test('shows SKU Master, Maintenance, Combo Pricing, Variants, Fabric Converter and Calculation', () => {
    open('/scm/products');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['SKU Master', 'Maintenance', 'Combo Pricing', 'Variants', 'Fabric Converter', 'Calculation']);
  });

  test('a hidden tab in the URL opens the renovation SKU Master', () => {
    open('/scm/products?tab=modular');
    expect(screen.getByRole('tab', { name: 'SKU Master' }).getAttribute('data-active')).toBe('true');
    expect(screen.getByRole('group', { name: 'Category group' })).toBeTruthy();
    expect(screen.getByText('New SKU')).toBeTruthy();
  });

  test('the Fabrics maintenance list is shown', () => {
    open('/scm/products?tab=maintenance');
    expect(screen.getAllByText('Fabrics').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Brandings').length).toBeGreaterThan(0);
  });

  test('the Calculation tab asks before unsaved changes are left behind', async () => {
    open('/scm/products?tab=calculation');
    expect(screen.getByRole('button', { name: /^Works - Painting/ }).getAttribute('aria-current')).toBe('true');
    fireEvent.change(screen.getByLabelText('Name of input 1'), { target: { value: 'Wall area' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Variants' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByDisplayValue('Wall area')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByDisplayValue('Wall')).toBeTruthy();
  });
});
