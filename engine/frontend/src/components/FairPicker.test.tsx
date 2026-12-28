import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FairOptionsResponse } from '../vendor/scm/lib/fair-options-queries';

const fixture = vi.hoisted(() => ({ data: null as FairOptionsResponse | null }));

const DATA: FairOptionsResponse = {
  date: '2026-09-13',
  running: [
    { key: 'mid valley|rex|2026-09-11|2026-09-13', venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', projectIds: [340, 341, 342, 2250] },
    { key: 'the commune kulai|inhome|2026-09-11|2026-09-13', venue: 'THE COMMUNE KULAI', organizer: 'INHOME', startDate: '2026-09-11', endDate: '2026-09-13', projectIds: [2258] },
  ],
  earlier: [
    { key: 'sunway pyramid convention centre|bighome|2026-09-04|2026-09-06', venue: 'SUNWAY PYRAMID CONVENTION CENTRE', organizer: 'BIGHOME', startDate: '2026-09-04', endDate: '2026-09-06', projectIds: [361] },
  ],
  venues: [
    { id: '11', name: 'AUSTIN INTERNATIONAL CONVENTION CENTRE' },
    { id: '12', name: 'SUNWAY PYRAMID CONVENTION CENTRE' },
  ],
};

const DATA_2026_09_14: FairOptionsResponse = {
  date: '2026-09-14',
  running: [],
  earlier: [
    { key: 'mid valley|rex|2026-09-11|2026-09-13', venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', projectIds: [340, 341, 342, 2250] },
  ],
  venues: [
    { id: '10', name: 'AUSTIN INTERNATIONAL CONVENTION CENTRE' },
    { id: '1', name: 'MID VALLEY' },
    { id: '28', name: 'SUNWAY PYRAMID CONVENTION CENTRE' },
  ],
};

const DATA_2026_10_MID_VALLEY: FairOptionsResponse = {
  date: '2026-10-08',
  running: [],
  earlier: [
    { key: 'mid valley|bighome|2026-10-02|2026-10-04', venue: 'MID VALLEY', organizer: 'BIGHOME', startDate: '2026-10-02', endDate: '2026-10-04', projectIds: [363] },
    { key: 'mid valley|mle|2026-09-25|2026-09-27', venue: 'MID VALLEY', organizer: 'MLE', startDate: '2026-09-25', endDate: '2026-09-27', projectIds: [313, 314, 316] },
    { key: 'mid valley|homelove|2026-09-17|2026-09-20', venue: 'MID VALLEY', organizer: 'HOMELOVE', startDate: '2026-09-17', endDate: '2026-09-20', projectIds: [2260] },
  ],
  venues: [{ id: '1', name: 'MID VALLEY' }],
};

vi.mock('../vendor/scm/lib/fair-options-queries', async (orig) => ({
  ...(await orig<typeof import('../vendor/scm/lib/fair-options-queries')>()),
  useFairOptions: () => ({ data: fixture.data ?? DATA, isLoading: false, isError: false }),
}));

import { FairDayPicker, FairPicker, type FairPickValue } from './FairPicker';

afterEach(() => { fixture.data = null; });

function renderPicker(value: FairPickValue, soDate = '2026-09-13') {
  const onChange = vi.fn();
  render(<FairPicker value={value} soDate={soDate} onChange={onChange} />);
  return { onChange };
}

const fairSelect = () => screen.getByLabelText('Fair') as HTMLSelectElement;
const shownText = (s: HTMLSelectElement) => s.selectedOptions.item(0)?.textContent ?? '';
const fairOptionLabels = () => [...fairSelect().options].map((o) => o.textContent);

describe('FairPicker — a row is a place plus an organizer', () => {
  it('labels every row VENUE — ORGANIZER (DATES) (owner 2026-09-16, 2026-09-19)', () => {
    renderPicker({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
    expect(screen.getByText('MID VALLEY — REX (11/09 - 13/09)')).toBeTruthy();
    expect(screen.getByText('THE COMMUNE KULAI — INHOME (11/09 - 13/09)')).toBeTruthy();
    expect(
      screen.getByText('SUNWAY PYRAMID CONVENTION CENTRE — BIGHOME (04/09 - 06/09)'),
    ).toBeTruthy();
  });

  it('keeps two fairs at ONE venue apart — the case venue-only labels erased', () => {
    fixture.data = DATA_2026_10_MID_VALLEY;
    renderPicker({ venue: null, organizer: null, startDate: null, endDate: null, day: null }, '2026-10-08');
    const fairs = fairOptionLabels().filter((l) => l.startsWith('MID VALLEY'));
    expect(fairs).toEqual([
      'MID VALLEY — BIGHOME (02/10 - 04/10)',
      'MID VALLEY — MLE (25/09 - 27/09)',
      'MID VALLEY — HOMELOVE (17/09 - 20/09)',
    ]);
    expect(new Set(fairs).size).toBe(3);
  });

  it('reads a SOLO roadshow as SOLO; an exhibition keeps its organizer (owner 2026-09-18)', () => {
    fixture.data = {
      ...DATA,
      running: [
        { key: 'ioi mall putrajaya|mall mgt|2026-09-11|2026-09-13', venue: 'IOI MALL PUTRAJAYA', organizer: 'MALL MGT', solo: true, startDate: '2026-09-11', endDate: '2026-09-13', projectIds: [1] },
        { key: 'mid valley|rex|2026-09-11|2026-09-13', venue: 'MID VALLEY', organizer: 'REX', solo: false, startDate: '2026-09-11', endDate: '2026-09-13', projectIds: [340] },
      ],
      earlier: [],
    };
    const { onChange } = renderPicker({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
    const labels = fairOptionLabels();
    expect(labels).toContain('IOI MALL PUTRAJAYA — SOLO (11/09 - 13/09)');
    expect(labels).toContain('MID VALLEY — REX (11/09 - 13/09)');
    expect(labels.some((l) => l.includes('MALL MGT'))).toBe(false);
    fireEvent.change(fairSelect(), { target: { value: 'fair:ioi mall putrajaya|mall mgt|2026-09-11|2026-09-13' } });
    expect(onChange).toHaveBeenCalledWith({
      venue: 'IOI MALL PUTRAJAYA', organizer: 'MALL MGT',
      startDate: '2026-09-11', endDate: '2026-09-13', day: null,
    });
  });

  it('sends the venue AND the organizer when a fair is picked', () => {
    const { onChange } = renderPicker({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
    fireEvent.change(fairSelect(), { target: { value: 'fair:mid valley|rex|2026-09-11|2026-09-13' } });
    expect(onChange).toHaveBeenCalledWith({ venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null });
  });

  it('shows the saved fair as selected when the order already has one', () => {
    renderPicker({ venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null });
    expect(fairSelect().value).toBe('fair:mid valley|rex|2026-09-11|2026-09-13');
    expect(screen.queryByLabelText('Place')).toBeNull();
  });
});

describe('FairPicker — Others is a PICK, never a text box', () => {
  it('offers no text input anywhere', () => {
    const { container } = render(
      <FairPicker value={{ venue: 'SUNWAY PYRAMID CONVENTION CENTRE', organizer: null, startDate: null, endDate: null, day: null }} soDate="2026-09-13" onChange={vi.fn()} />,
    );
    expect(container.querySelectorAll('input').length).toBe(0);
  });

  it('opens the venue master when the operator picks Others, keeping the place on the order', () => {
    const { onChange } = renderPicker({ venue: 'SUNWAY PYRAMID CONVENTION CENTRE', organizer: null, startDate: null, endDate: null, day: null });
    expect(screen.queryByLabelText('Place')).toBeNull();
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    expect(onChange).toHaveBeenCalledWith({ venue: 'SUNWAY PYRAMID CONVENTION CENTRE', organizer: null, startDate: null, endDate: null, day: null });
    const place = screen.getByLabelText('Place') as HTMLSelectElement;
    expect(place.value).toBe('SUNWAY PYRAMID CONVENTION CENTRE');
    expect(screen.getByText('AUSTIN INTERNATIONAL CONVENTION CENTRE')).toBeTruthy();
    expect(shownText(fairSelect())).toBe('SUNWAY PYRAMID CONVENTION CENTRE');
  });

  it('KEEPS the place already on the order when switching to Others', () => {
    const { onChange } = renderPicker({ venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null });
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    expect(onChange).toHaveBeenCalledWith({ venue: 'MID VALLEY', organizer: null, startDate: null, endDate: null, day: null });
  });

  it('still shows a venue the master no longer lists', () => {
    renderPicker({ venue: 'A VENUE NOBODY MASTERS', organizer: null, startDate: null, endDate: null, day: null });
    expect(shownText(fairSelect())).toBe('A VENUE NOBODY MASTERS');
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    const place = screen.getByLabelText('Place') as HTMLSelectElement;
    expect(place.value).toBe('A VENUE NOBODY MASTERS');
  });

  it('picking a place sends it with NO organizer', () => {
    const { onChange } = renderPicker({ venue: 'SUNWAY PYRAMID CONVENTION CENTRE', organizer: null, startDate: null, endDate: null, day: null });
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    fireEvent.change(screen.getByLabelText('Place'), {
      target: { value: 'AUSTIN INTERNATIONAL CONVENTION CENTRE' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      venue: 'AUSTIN INTERNATIONAL CONVENTION CENTRE',
      organizer: null,
      startDate: null,
      endDate: null, day: null,
    });
  });

  it('clears both when the operator picks the blank row', () => {
    const { onChange } = renderPicker({ venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null });
    fireEvent.change(fairSelect(), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
  });

  it('a blank form can reach the venue master through Others', () => {
    const { onChange } = renderPicker({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    expect(onChange).toHaveBeenCalledWith({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
    expect(fairSelect().value).toBe('__others__');
    const place = screen.getByLabelText('Place') as HTMLSelectElement;
    expect(place.value).toBe('');
    expect(screen.getByText('AUSTIN INTERNATIONAL CONVENTION CENTRE')).toBeTruthy();
  });

  it('picking a fair closes the place list again', () => {
    const { onChange } = renderPicker({ venue: 'SUNWAY PYRAMID CONVENTION CENTRE', organizer: null, startDate: null, endDate: null, day: null });
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    expect(screen.getByLabelText('Place')).toBeTruthy();
    fireEvent.change(fairSelect(), { target: { value: 'fair:mid valley|rex|2026-09-11|2026-09-13' } });
    expect(onChange).toHaveBeenLastCalledWith({
      venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null,
    });
    expect(screen.queryByLabelText('Place')).toBeNull();
  });
});

describe('FairPicker — a place already on the order IS the value (owner 2026-09-15)', () => {
  it('HC-SO-2609-071 in edit mode reads MID VALLEY, not "Others — pick a place instead"', () => {
    fixture.data = DATA_2026_09_14;
    renderPicker({ venue: 'MID VALLEY', organizer: null, startDate: null, endDate: null, day: null }, '2026-09-14');
    expect(fairSelect().value).not.toBe('__others__');
    expect(shownText(fairSelect())).toBe('MID VALLEY');
    expect(screen.queryByLabelText('Place')).toBeNull();
  });

  it('does not light up a fair the order is not linked to', () => {
    fixture.data = DATA_2026_09_14;
    renderPicker({ venue: 'MID VALLEY', organizer: null, startDate: null, endDate: null, day: null }, '2026-09-14');
    expect(fairSelect().value).not.toBe('fair:mid valley|rex|2026-09-11|2026-09-13');
  });

  it('files a fair that already ended under "Recently closed", and can still pick it', () => {
    fixture.data = DATA_2026_09_14;
    const onChange = vi.fn();
    const { container } = render(
      <FairPicker
        value={{ venue: null, organizer: null, startDate: null, endDate: null, day: null }}
        soDate="2026-09-14"
        onChange={onChange}
      />,
    );
    const labels = [...container.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'));
    expect(labels).not.toContain('Later this month');
    expect(labels).not.toContain('Other fairs this month');
    expect(labels).toContain('Recently closed (last 4 weeks)');

    const select = container.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'fair:mid valley|rex|2026-09-11|2026-09-13' } });
    expect(onChange).toHaveBeenLastCalledWith({
      venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null,
    });
  });

  it('shows the DATES on every row, so the operator can say which occurrence', () => {
    fixture.data = DATA_2026_09_14;
    const { container } = render(
      <FairPicker
        value={{ venue: null, organizer: null, startDate: null, endDate: null, day: null }}
        soDate="2026-09-14"
        onChange={vi.fn()}
      />,
    );
    const texts = [...container.querySelectorAll('optgroup option')].map((o) => o.textContent);
    expect(texts).toContain('MID VALLEY — REX (11/09 - 13/09)');
  });
});

describe('FairPicker — a recorded pick reads back as its event', () => {
  it('an order linked to MLE 25/09 - 27/09 shows that row, not its neighbours at the same venue', () => {
    fixture.data = DATA_2026_10_MID_VALLEY;
    renderPicker({ venue: 'MID VALLEY', organizer: 'MLE', startDate: '2026-09-25', endDate: '2026-09-27', day: null }, '2026-10-08');
    expect(fairSelect().value).toBe('fair:mid valley|mle|2026-09-25|2026-09-27');
    expect(shownText(fairSelect())).toBe('MID VALLEY — MLE (25/09 - 27/09)');
  });

  it('a linked event no longer in the list still reads back whole', () => {
    fixture.data = DATA_2026_09_14;
    renderPicker({ venue: 'MID VALLEY', organizer: 'MLE', startDate: '2026-08-08', endDate: '2026-08-09', day: null }, '2026-09-14');
    expect(shownText(fairSelect())).toBe('MID VALLEY — MLE (08/08 - 09/08)');
  });
});

describe('FairPicker — the DAY starts empty whenever the event changes', () => {
  it("a new event arrives with no day: which day is the operator's answer", () => {
    const { onChange } = renderPicker({ venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: '2026-09-12' });
    fireEvent.change(fairSelect(), { target: { value: 'fair:the commune kulai|inhome|2026-09-11|2026-09-13' } });
    expect(onChange).toHaveBeenCalledWith({ venue: 'THE COMMUNE KULAI', organizer: 'INHOME', startDate: '2026-09-11', endDate: '2026-09-13', day: null });
  });

  it('a one-day fair has only one day to give, so it is filled in', () => {
    fixture.data = {
      ...DATA,
      running: [{ key: 'ioi city mall|rex|2026-09-13|', venue: 'IOI CITY MALL', organizer: 'REX', startDate: '2026-09-13', endDate: null, projectIds: [7] }],
    };
    const { onChange } = renderPicker({ venue: null, organizer: null, startDate: null, endDate: null, day: null });
    fireEvent.change(fairSelect(), { target: { value: 'fair:ioi city mall|rex|2026-09-13|' } });
    expect(onChange).toHaveBeenCalledWith({ venue: 'IOI CITY MALL', organizer: 'REX', startDate: '2026-09-13', endDate: null, day: '2026-09-13' });
  });

  it('Others drops the day with the event', () => {
    const { onChange } = renderPicker({ venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: '2026-09-12' });
    fireEvent.change(fairSelect(), { target: { value: '__others__' } });
    expect(onChange).toHaveBeenCalledWith({ venue: 'MID VALLEY', organizer: null, startDate: null, endDate: null, day: null });
  });
});

describe('FairDayPicker — the second column', () => {
  const REX: FairPickValue = { venue: 'MID VALLEY', organizer: 'REX', startDate: '2026-09-11', endDate: '2026-09-13', day: null };
  const renderDays = (value: FairPickValue) => {
    const onChange = vi.fn();
    const { container } = render(<FairDayPicker value={value} soDate="2026-09-13" onChange={onChange} />);
    return { onChange, container };
  };
  const dayLabels = () => [...(screen.getByLabelText('Fair day') as HTMLSelectElement).options].map((o) => o.textContent);

  it('offers every day of the picked event, in the house DD/MM', () => {
    renderDays(REX);
    expect(dayLabels()).toEqual(['—', '11/09', '12/09', '13/09']);
  });

  it('stops at the order date — a day that has not come yet is not offered', () => {
    renderDays({ ...REX, startDate: '2026-09-12', endDate: '2026-09-15' });
    expect(dayLabels()).toEqual(['—', '12/09', '13/09']);
  });

  it('choosing a day sends the pick with that day', () => {
    const { onChange } = renderDays(REX);
    fireEvent.change(screen.getByLabelText('Fair day'), { target: { value: '2026-09-12' } });
    expect(onChange).toHaveBeenCalledWith({ ...REX, day: '2026-09-12' });
  });

  it('a saved day reads back, even one the list no longer offers', () => {
    renderDays({ ...REX, startDate: '2026-09-12', endDate: '2026-09-15', day: '2026-09-15' });
    const select = screen.getByLabelText('Fair day') as HTMLSelectElement;
    expect(select.value).toBe('2026-09-15');
    expect(shownText(select)).toBe('15/09');
  });

  it('a place alone has no days, so there is nothing to show', () => {
    const { container } = renderDays({ venue: 'MID VALLEY', organizer: null, startDate: null, endDate: null, day: null });
    expect(container.querySelector('select')).toBeNull();
  });
});
