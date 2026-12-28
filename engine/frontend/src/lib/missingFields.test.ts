import { afterEach, describe, expect, test, vi } from 'vitest';
import { missingFieldsMessage, scrollToFirstMissing } from './missingFields';

describe('missingFieldsMessage: N missing fields give one message naming N fields (walk card F4)', () => {
  test('none missing says nothing', () => {
    expect(missingFieldsMessage([])).toBeNull();
    expect(missingFieldsMessage([false, null, undefined, ' '])).toBeNull();
  });

  test('one field is named on its own', () => {
    expect(missingFieldsMessage(['Brand'])).toBe('Fill in Brand.');
  });

  test('every missing field in one sentence, counted, in the order of the form', () => {
    const fields = ['Brand', 'Customer name', 'Phone number', 'Address line 1', 'State', 'City', 'Postcode', 'Unit', 'Project PIC'];
    const msg = missingFieldsMessage(fields);
    expect(msg).toBe('Fill in 9 fields: Brand, Customer name, Phone number, Address line 1, State, City, Postcode, Unit and Project PIC.');
    for (const f of fields) expect(msg).toContain(f);
  });

  test('a field named twice is counted once; skipped checks are left out', () => {
    expect(missingFieldsMessage(['Code', false, 'Name', 'Code', null])).toBe('Fill in 2 fields: Code and Name.');
  });
});

describe('scrollToFirstMissing', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  test('takes the person to the first marked field, in the order of the page, and puts the cursor in it', () => {
    document.body.innerHTML = `
      <form id="f">
        <input id="ok" />
        <div data-missing="true"><label>Brand</label><select id="brand"><option></option></select></div>
        <input id="code" aria-invalid="true" />
      </form>`;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    scrollToFirstMissing(document.getElementById('f'));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.id).toBe('brand');
  });

  test('nothing marked: nothing moves', () => {
    document.body.innerHTML = '<form id="f"><input id="a" /></form>';
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    scrollToFirstMissing(document.getElementById('f'));
    expect(scroll).not.toHaveBeenCalled();
  });
});
