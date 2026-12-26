import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CostAnchorCard } from './CostAnchorCard';
import type { ProductCostAnchor } from '../../vendor/scm/lib/mfg-products-queries';

/* The product Cost card — the four states from the approved
   SKU-drawer mockup. Renders on props alone (no router / query context), so the
   whole display decision is testable in isolation. Money is integer sen. */

const base: ProductCostAnchor = {
  state: 'ok',
  reason: null,
  anchorSupplierId: 'sup-1',
  anchorSupplierName: 'HOOKKA INDUSTRIES',
  costSen: 106000,
  costedCount: 1,
  totalCount: 1,
};

const renderCard = (anchor: ProductCostAnchor, onOpen = vi.fn(), fallback: string | null = null) =>
  render(<CostAnchorCard anchor={anchor} onOpenSupplier={onOpen} fallbackSupplierId={fallback} />);

describe('CostAnchorCard', () => {
  it('ok, single supplier: shows the cost, "From supplier price", the supplier and "only supplier"', () => {
    renderCard(base);
    expect(screen.getByText('RM 1,060.00')).toBeTruthy();
    expect(screen.getByText('From supplier price')).toBeTruthy();
    expect(screen.getByText('HOOKKA INDUSTRIES')).toBeTruthy();
    expect(screen.getByText('only supplier')).toBeTruthy();
  });

  it('ok, several suppliers agree: shows "highest full set (N of M)"', () => {
    renderCard({ ...base, costedCount: 2, totalCount: 3 });
    expect(screen.getByText('highest full set (2 of 3)')).toBeTruthy();
  });

  it('conflict: amber "took highest" and a Review / fix action that opens the anchor supplier', () => {
    const onOpen = vi.fn();
    renderCard({ ...base, state: 'conflict', costedCount: 2, totalCount: 2 }, onOpen);
    expect(screen.getByText('Suppliers differ · took highest')).toBeTruthy();
    fireEvent.click(screen.getByText('Review / fix'));
    expect(onOpen).toHaveBeenCalledWith('sup-1');
  });

  it('empty with a supplier: red gap, blank-price copy, Open supplier prices opens that supplier', () => {
    const onOpen = vi.fn();
    renderCard(
      { ...base, state: 'empty', reason: 'no_supplier_with_cost', anchorSupplierId: null, anchorSupplierName: null, costSen: null, costedCount: 0, totalCount: 1 },
      onOpen,
      'sup-9',
    );
    expect(screen.getByText('Supplier price missing')).toBeTruthy();
    expect(screen.getByText('Empty')).toBeTruthy();
    fireEvent.click(screen.getByText('Open supplier prices'));
    expect(onOpen).toHaveBeenCalledWith('sup-9');
  });

  it('empty with nothing bound: prompts to add a supplier, no Fix button', () => {
    renderCard(
      { ...base, state: 'empty', reason: 'no_supplier_binding', anchorSupplierId: null, anchorSupplierName: null, costSen: null, costedCount: 0, totalCount: 0 },
      vi.fn(),
      null,
    );
    expect(screen.getByText(/No supplier price yet/)).toBeTruthy();
    expect(screen.queryByText('Open supplier prices')).toBeNull();
  });

  it('service: "Service item", no cost figure, no supplier anchor', () => {
    renderCard({ ...base, state: 'service', anchorSupplierId: null, anchorSupplierName: null, costSen: null, costedCount: 0, totalCount: 0 });
    expect(screen.getByText('Service item')).toBeTruthy();
    expect(screen.getByText(/not priced from suppliers/)).toBeTruthy();
  });

  /* Experience walk W3-8: a customer-supplied SKU (cost 0 by design) showed red "Missing price · binding gap". */
  it('customer-supplied: no warning, no Open supplier prices, cost RM 0.00 and why', () => {
    renderCard({ ...base, state: 'customer', anchorSupplierId: null, anchorSupplierName: null, costSen: 0, costedCount: 0, totalCount: 1 }, vi.fn(), 'cust-1');
    expect(screen.getByText('Customer-supplied')).toBeTruthy();
    expect(screen.getByText('RM 0.00')).toBeTruthy();
    expect(screen.getByText(/The customer buys this item/)).toBeTruthy();
    expect(screen.queryByText(/Supplier price missing|Empty/)).toBeNull();
    expect(screen.queryByText('Open supplier prices')).toBeNull();
  });

  it('cost hidden (finance-gated, costSen null) still shows the anchor and state', () => {
    renderCard({ ...base, costSen: null });
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('From supplier price')).toBeTruthy();
    expect(screen.getByText('HOOKKA INDUSTRIES')).toBeTruthy();
  });
});
