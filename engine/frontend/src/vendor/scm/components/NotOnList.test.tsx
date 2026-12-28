// Walk W1-1 and W2-6 (26 Dec 2026): converting a quotation and creating a project stopped at the address. The State
// picker read "No states seeded" and the City picker "No match for "Kuala"", with nothing about what to do. Addresses
// are still picked from the list only (owner, 24 Jul 2026); the pickers now say the place is not on the list yet and
// that it is added in SO Maintenance, with a link there for whoever may add places.
//
// Unmount is handled by the global afterEach(cleanup) in src/test-setup.ts.

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { SO_MAINTENANCE_PLACES, notOnListText } from '../lib/address-cascade';
import type { LocalityRow } from '../lib/localities-queries';

let canAdd = false;
let rows: LocalityRow[] = [];

vi.mock('../lib/auth', () => ({ useAuth: () => ({ staff: null, canWriteScmConfig: canAdd }) }));
vi.mock('../lib/localities-queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/localities-queries')>();
  return { ...actual, useLocalities: (() => ({ data: rows, isLoading: false })) as unknown as typeof actual.useLocalities };
});

import { NotOnList } from './NotOnList';
import { SearchableSelect } from './SearchableSelect';
import { StatePicker } from './StatePicker';

const city = () => render(
  <SearchableSelect value="" onChange={() => {}} ariaLabel="City" options={[{ value: 'Kuala Lumpur', label: 'Kuala Lumpur' }]}
    noMatch={(typed) => <NotOnList kind="city" typed={typed} />} />,
);
const typeIn = (box: HTMLElement, text: string) => { fireEvent.focus(box); fireEvent.change(box, { target: { value: text } }); };

describe('a state or city not on the list', () => {
  test('is said in a sentence, with what to do next', () => {
    expect(notOnListText('city', ' Kualax ', false)).toEqual({ said: 'Kualax is not on the city list yet.', next: 'Ask an admin to add it in SO Maintenance.' });
    expect(notOnListText('state', '', true)).toEqual({ said: 'There are no states on the list yet.', next: 'Add them in SO Maintenance.' });
  });

  test('the City picker says the typed city is not on the list; it is never taken as typed', () => {
    canAdd = false;
    city();
    typeIn(screen.getByRole('textbox'), 'Kualax');
    expect(screen.getByText(/Kualax is not on the city list yet\. Ask an admin to add it in SO Maintenance\./)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.body.textContent).not.toMatch(/No match/);
  });

  test('whoever may add places gets a link to SO Maintenance, in a new tab so the form is kept', () => {
    canAdd = true;
    city();
    typeIn(screen.getByRole('textbox'), 'Kualax');
    const link = screen.getByRole('link', { name: 'Add it in SO Maintenance.' });
    expect(link.getAttribute('href')).toBe(SO_MAINTENANCE_PLACES);
    expect(link.getAttribute('target')).toBe('_blank');
    canAdd = false;
  });

  test('the State picker with an empty list says so in plain words, not "seeded"', () => {
    rows = [];
    render(<StatePicker value="" onChange={() => {}} />);
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('No states on the list yet');
    expect(screen.getByRole('note').textContent).toBe('There are no states on the list yet. Ask an admin to add them in SO Maintenance.');
    expect(document.body.textContent).not.toMatch(/seeded/);
  });

  test('the State picker with a typed state not on the list says so', () => {
    rows = [{ postcode: '50000', city: 'Kuala Lumpur', state: 'Kuala Lumpur', stateCode: 'KUL', country: 'Malaysia' }];
    render(<StatePicker value="" onChange={() => {}} />);
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Sabahx' } });
    expect(screen.getByText(/Sabahx is not on the state list yet\./)).toBeTruthy();
  });
});
