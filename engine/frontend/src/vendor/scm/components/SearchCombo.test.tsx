import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SearchCombo, type ComboOption } from './SearchCombo';

const OPTIONS: ComboOption[] = Array.from({ length: 12 }, (_, i) => ({
  value: `900-A${String(i + 1).padStart(3, '0')}`,
  label: `900-A${String(i + 1).padStart(3, '0')} · ADVERTISEMENT ${i + 1}`,
  group: 'Expenses',
}));

afterEach(() => { vi.restoreAllMocks(); });

function openAt(top: number, bottom: number) {
  render(
    <div style={{ overflow: 'hidden', height: 40 }}>
      <SearchCombo options={OPTIONS} value="" onChange={() => {}} aria-label="Account" />
    </div>,
  );
  const input = screen.getByRole('combobox');
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({
    top, bottom, left: 40, right: 240, width: 200, height: bottom - top, x: 40, y: top,
    toJSON: () => ({}),
  } as DOMRect);
  fireEvent.focus(input);
  return screen.getByRole('listbox');
}

describe('SearchCombo panel placement', () => {
  test('every hit renders — the list is never truncated to what happens to be visible', () => {
    const listbox = openAt(100, 130);
    expect(listbox.querySelectorAll('[role="option"]')).toHaveLength(12);
  });

  test('the panel is a BODY portal — an overflow:hidden card cannot clip it', () => {
    const listbox = openAt(100, 130);
    expect(listbox.parentElement).toBe(document.body);
    expect(listbox.style.position).toBe('fixed');
    expect(listbox.style.left).toBe('40px');
    expect(listbox.style.width).toBe('440px');
  });

  test('room below → sits under the input at the full 280', () => {
    const listbox = openAt(100, 130);
    expect(listbox.style.top).toBe('132px');
    expect(listbox.style.bottom).toBe('');
    expect(listbox.style.maxHeight).toBe('280px');
  });

  test('cramped below with room above → opens ABOVE the input', () => {
    const listbox = openAt(600, 630);
    expect(listbox.style.bottom).toBe('170px');
    expect(listbox.style.top).toBe('');
    expect(listbox.style.maxHeight).toBe('280px');
  });

  test('cramped on BOTH sides → stays on the larger side, shrunk to what fits', () => {
    const listbox = openAt(100, 620);
    expect(listbox.style.top).toBe('622px');
    expect(listbox.style.maxHeight).toBe('140px');
  });
});
