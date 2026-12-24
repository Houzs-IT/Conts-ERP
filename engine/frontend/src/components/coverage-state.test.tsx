import { describe, expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DocumentLinesExpansion, type DocumentDrillLine } from './DocumentLinesExpansion';
import { SoSourceChips } from './SoSourceChips';
import { coverageStateOf } from './coverage-state';

const line: DocumentDrillLine = {
  itemGroup: 'bedframe', code: 'TRION-A-K', description: 'TRION (A)-(K)',
  description2: null, variants: null, qty: 1, amountSen: 0,
  assignedSos: [], deliveredDos: [],
};

describe('a drill-down cell never states an answer it does not have', () => {
  test('LOADING says so — it does not say STOCK', () => {
    render(<DocumentLinesExpansion isLoading={false} coverage="loading" lines={[line]} showAssignment />);
    expect(screen.getByText('WORKING…')).toBeTruthy();
    expect(screen.queryByText('STOCK')).toBeNull();
  });

  test('READY with nothing assigned is the honest empty answer, and still says STOCK', () => {
    render(<DocumentLinesExpansion isLoading={false} coverage="ready" lines={[line]} showAssignment />);
    expect(screen.getByText('STOCK')).toBeTruthy();
    expect(screen.queryByText('WORKING…')).toBeNull();
  });

  test('a FAILED read is not an empty result — it gets its own words', () => {
    render(<DocumentLinesExpansion isLoading={false} coverage="unavailable" lines={[line]} showAssignment />);
    expect(screen.getByText('NOT LOADED')).toBeTruthy();
    expect(screen.queryByText('STOCK')).toBeNull();
  });

  test('the LINES still render while coverage is loading — the list is not held back', () => {
    const { container } = render(
      <DocumentLinesExpansion isLoading={false} coverage="loading" lines={[line]} showAssignment />,
    );
    expect(container.textContent).toContain('TRION');
    expect(screen.queryByText('Loading lines…')).toBeNull();
  });

  test("Incoming PO shows WORKING, not a dash, before its query lands", () => {
    const { container } = render(<SoSourceChips line={{}} coverage="loading" />);
    expect(screen.getByText('WORKING…')).toBeTruthy();
    expect(container.textContent).not.toContain('—');
  });

  test('Incoming PO keeps the dash once the answer really is none', () => {
    render(<SoSourceChips line={{}} coverage="ready" />);
    expect(screen.getByText('—')).toBeTruthy();
  });
});

describe("the SO Incoming PO chip prefers the line's OWN purchase order (owner 2026-09-22)", () => {
  test("a bound PO wins over the shipped-batch trace (which can be another order's PO)", () => {
    render(
      <SoSourceChips
        line={{ bound_source_pos: ['HC-PO-009863'], shipped_source_pos: ['HC-PO-010095'], delivered_qty: 1, remaining_qty: 0 }}
        coverage="ready"
      />,
    );
    expect(screen.getByText('HC-PO-009863')).toBeTruthy();
    expect(screen.queryByText('HC-PO-010095')).toBeNull();
  });

  test('with no bound PO, it falls back to the shipped-batch trace', () => {
    render(
      <SoSourceChips
        line={{ shipped_source_pos: ['HC-PO-010095'], delivered_qty: 1, remaining_qty: 0 }}
        coverage="ready"
      />,
    );
    expect(screen.getByText('HC-PO-010095')).toBeTruthy();
  });
});

describe('coverageStateOf maps a query to the three states', () => {
  test('loading beats error beats ready', () => {
    expect(coverageStateOf({ isLoading: true, isError: true })).toBe('loading');
    expect(coverageStateOf({ isLoading: false, isError: true })).toBe('unavailable');
    expect(coverageStateOf({ isLoading: false, isError: false })).toBe('ready');
    expect(coverageStateOf({ isLoading: false })).toBe('ready');
  });
});

describe('the line’s own PO on the SO surface', () => {
  test('shows when it is due, and stops once the line is delivered', () => {
    const own = { bound_source_pos: ['TC-PO-1'], bound_source_etas: { 'TC-PO-1': '2026-11-18' }, remaining_qty: 1 };
    const { container, rerender } = render(<SoSourceChips line={own} coverage="ready" />);
    expect(container.textContent).toContain('ETA');
    rerender(<SoSourceChips line={{ ...own, remaining_qty: 0 }} coverage="ready" />);
    expect(container.textContent).not.toContain('ETA');
  });
});
