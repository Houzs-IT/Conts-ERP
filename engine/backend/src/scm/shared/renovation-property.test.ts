import { describe, expect, test } from 'vitest';
import {
  cleanRoomName,
  cleanRoomSections,
  missingRoomSections,
  roomsWithLineRooms,
  parseCount,
  bedroomsAsTyped,
  parseBedrooms,
  projectNameFrom,
  REQUIRED_FIELDS,
  SHARED_FIELDS,
  STRUCTURED_PROJECT_COLUMNS,
  siteAddressFromParts,
  parseSqft,
  readPropertyInput,
  renoSoRequiredProblems,
  roomSectionHeadings,
  siteAddressFromSo,
  soAddressFromSite,
  soOpenForProjectSync,
} from './renovation-property';

describe('reading the property fields', () => {
  test('counts are whole numbers 0..20, blank is null', () => {
    expect(parseCount('')).toBeNull();
    expect(parseCount(null)).toBeNull();
    expect(parseCount('3')).toBe(3);
    expect(parseCount(0)).toBe(0);
    expect(parseCount('2.5')).toBeNaN();
    expect(parseCount('-1')).toBeNaN();
    expect(parseCount('21')).toBeNaN();
  });

  test('square feet takes commas and 2 decimals, refuses zero and words', () => {
    expect(parseSqft('1,250')).toBe(1250);
    expect(parseSqft('980.5')).toBe(980.5);
    expect(parseSqft(' ')).toBeNull();
    expect(parseSqft('0')).toBeNaN();
    expect(parseSqft('12.345')).toBeNaN();
    expect(parseSqft('big')).toBeNaN();
  });

  test('invalid values come back as problems and as null', () => {
    const r = readPropertyInput({ propertyType: ' Condo ', layoutLabel: '3 bed 2 bath', bedrooms: '3', bathrooms: 'x', builtUpSqft: '-5' });
    expect(r.value).toEqual({ propertyType: 'Condo', layoutLabel: '3 bed 2 bath', bedrooms: 3, bedroomsText: '3', bathrooms: null, builtUpSqft: null, landAreaSqft: null, landSize: '' });
    expect(r.problems.map((p) => p.code)).toEqual(['bathrooms_invalid', 'sqft_invalid']);
  });
});

describe('what a renovation SO must have', () => {
  const full = {
    customerName: 'Tan Ah Kow', phone: '+60123456789', address1: 'A-12-3 Skyline Residence', unitNo: 'A-12-3',
    property: { propertyType: 'Condo', layoutLabel: '3 bed 2 bath', bedrooms: 3, bathrooms: 2, builtUpSqft: 1100 },
  };

  test('a complete order has no problems; zero bedrooms (studio) counts as given', () => {
    expect(renoSoRequiredProblems(full)).toEqual([]);
    expect(renoSoRequiredProblems({ ...full, property: { ...full.property, bedrooms: 0 } })).toEqual([]);
  });

  test('every missing field is named, in form order', () => {
    const p = renoSoRequiredProblems({
      customerName: ' ', phone: '', address1: '', unitNo: ' ', isNew: true,
      property: { propertyType: '', layoutLabel: '', bedrooms: null, bathrooms: null, builtUpSqft: null },
    });
    expect(p.map((x) => x.field)).toEqual(['Customer name', 'Phone number', 'Address line 1', 'Address line 2', 'State', 'City', 'Postcode', 'Unit', 'Property type', 'Layout']);
  });

  test('a blank unit is refused; a blank built-up size is accepted', () => {
    expect(renoSoRequiredProblems({ ...full, unitNo: '  ' }).map((x) => x.field)).toEqual(['Unit']);
    expect(renoSoRequiredProblems({ ...full, property: { ...full.property, builtUpSqft: null } })).toEqual([]);
  });

  test('a typed layout name counts without bedroom and bathroom counts', () => {
    expect(renoSoRequiredProblems({ ...full, property: { ...full.property, layoutLabel: 'Duplex', bedrooms: null, bathrooms: null } })).toEqual([]);
  });

  test('a missing phone is named', () => {
    expect(renoSoRequiredProblems({ ...full, phone: '' }).map((x) => x.field)).toEqual(['Phone number']);
  });

  test('the extra address lines are asked only of a new record', () => {
    expect(renoSoRequiredProblems(full)).toEqual([]);
    expect(renoSoRequiredProblems({ ...full, isNew: true }).map((x) => x.field)).toEqual(['Address line 2', 'State', 'City', 'Postcode']);
  });
});

describe('the address moves between the SO lines and the project site address', () => {
  test('two lines join with a newline and split back', () => {
    const site = siteAddressFromSo('A-12-3 Skyline Residence', 'Jalan Ampang');
    expect(site).toBe('A-12-3 Skyline Residence\nJalan Ampang');
    expect(soAddressFromSite(site)).toEqual({ address1: 'A-12-3 Skyline Residence', address2: 'Jalan Ampang' });
  });

  test('blank lines drop; extra lines fold into line 2', () => {
    expect(siteAddressFromSo('  ', 'Only line')).toBe('Only line');
    expect(soAddressFromSite('One\n\nTwo\nThree')).toEqual({ address1: 'One', address2: 'Two, Three' });
    expect(soAddressFromSite(null)).toEqual({ address1: '', address2: '' });
  });
});

describe('which linked SOs a project edit may still change', () => {
  test('only a standard order in draft or confirmed that has not been proceeded', () => {
    expect(soOpenForProjectSync({ so_kind: 'STANDARD', status: 'DRAFT' })).toBe(true);
    expect(soOpenForProjectSync({ so_kind: 'STANDARD', status: 'CONFIRMED', processing_date: null })).toBe(true);
    expect(soOpenForProjectSync({ so_kind: null, status: 'CONFIRMED' })).toBe(true);
    expect(soOpenForProjectSync({ so_kind: 'STANDARD', status: 'CONFIRMED', processing_date: '2026-10-20' })).toBe(false);
    expect(soOpenForProjectSync({ so_kind: 'STANDARD', status: 'CONFIRMED', proceeded_at: '2026-10-14T01:00:00Z' })).toBe(false);
    expect(soOpenForProjectSync({ so_kind: 'STANDARD', status: 'DELIVERED' })).toBe(false);
    expect(soOpenForProjectSync({ so_kind: 'STANDARD', status: 'CANCELLED' })).toBe(false);
    expect(soOpenForProjectSync({ so_kind: 'RENOVATION', status: 'RENO_CONFIRMED' })).toBe(false);
  });
});

describe('room sections from a layout', () => {
  test('living hall first, bedrooms, bathrooms, common area last', () => {
    expect(roomSectionHeadings(3, 2)).toEqual(['Living hall', 'Bedroom 1', 'Bedroom 2', 'Bedroom 3', 'Bathroom 1', 'Bathroom 2', 'Common area']);
    expect(roomSectionHeadings(0, 1)).toEqual(['Living hall', 'Bathroom 1', 'Common area']);
  });

  test('sections already there (any case or spacing) are not added again; order is kept', () => {
    expect(missingRoomSections(['LIVING HALL', 'bedroom  2', 'Kitchen'], 2, 1)).toEqual(['Bedroom 1', 'Bathroom 1', 'Common area']);
    expect(missingRoomSections(roomSectionHeadings(2, 2), 2, 2)).toEqual([]);
  });
});

describe('rooms stored on a renovation SO', () => {
  test('names are trimmed to single spaces; blanks and repeats (any case) drop; order kept', () => {
    expect(cleanRoomSections([' Living  hall ', 'Bedroom 1', 'living hall', '', 7, 'Common area'])).toEqual(['Living hall', 'Bedroom 1', 'Common area']);
    expect(cleanRoomSections('Living hall')).toEqual([]);
    expect(cleanRoomName(null)).toBe('');
    expect(cleanRoomName('x'.repeat(100))).toHaveLength(80);
  });

  test('at most 60 rooms', () => {
    expect(cleanRoomSections(Array.from({ length: 70 }, (_, i) => `Room ${i}`))).toHaveLength(60);
  });

  test('a room a line names joins the list after the known ones', () => {
    expect(roomsWithLineRooms(['Living hall'], ['', 'Kitchen', 'living hall'])).toEqual(['Living hall', 'Kitchen']);
  });
});

describe('a renovation project is named after its building and unit', () => {
  test('building + unit, whichever is filled, single spaces', () => {
    expect(projectNameFrom(' Vista  Harmoni ', 'B-8-2', 'Lee')).toBe('Vista Harmoni B-8-2');
    expect(projectNameFrom('', 'B-8-2', 'Lee')).toBe('B-8-2');
    expect(projectNameFrom('Vista Harmoni', null, 'Lee')).toBe('Vista Harmoni');
  });
  test('the customer name when both are empty', () => {
    expect(projectNameFrom('', ' ', ' Lee Wei Ming ')).toBe('Lee Wei Ming');
    expect(projectNameFrom(null, undefined, null)).toBe('');
  });
});

describe('the SO and the project ask for the same fields (owner, 14 Oct 2026)', () => {
  test('every shared field has a column on both sides, once, in form order', () => {
    expect(SHARED_FIELDS.map((f) => f.key)).toEqual([
      'customerName', 'customerPhone', 'customerEmail', 'salespersonId',
      'address1', 'address2', 'state', 'city', 'postcode', 'country', 'salesLocation',
      'building', 'unitNo', 'propertyType', 'layoutLabel', 'bedrooms', 'bedroomsText', 'bathrooms', 'builtUpSqft', 'landAreaSqft', 'landSize',
    ]);
    expect(new Set(SHARED_FIELDS.map((f) => f.project)).size).toBe(SHARED_FIELDS.length);
    expect(new Set(SHARED_FIELDS.map((f) => f.so)).size).toBe(SHARED_FIELDS.length);
  });

  test('the structured address and the salesperson are the columns 0115 adds', () => {
    expect(STRUCTURED_PROJECT_COLUMNS.every((c) => SHARED_FIELDS.some((f) => f.project === c))).toBe(true);
  });

  test('the required list is what renoSoRequiredProblems asks for', () => {
    const missingProblems = renoSoRequiredProblems({ customerName: '', phone: '', address1: '', unitNo: '', isNew: true, property: { propertyType: '', layoutLabel: '', bedrooms: null, bathrooms: null, builtUpSqft: null } });
    expect(missingProblems.map((x) => x.field)).toEqual([...REQUIRED_FIELDS]);
  });

  test("the project's single address text joins the structured address", () => {
    expect(siteAddressFromParts({ address1: 'B-8-2 Vista Harmoni', address2: 'Jalan Cheras', postcode: '56000', city: 'Kuala Lumpur', state: 'W.P. Kuala Lumpur' }))
      .toBe('B-8-2 Vista Harmoni\nJalan Cheras\n56000 Kuala Lumpur\nW.P. Kuala Lumpur');
    expect(siteAddressFromParts({ address1: 'Only line' })).toBe('Only line');
  });
});

describe('bedrooms typed as 1+1', () => {
  test('the typed text is shown only while it matches the count', () => {
    expect(bedroomsAsTyped(1, '1+1')).toBe('1+1');
    expect(bedroomsAsTyped(2, '1+1')).toBe('2');
    expect(bedroomsAsTyped(1, null)).toBe('1');
    expect(bedroomsAsTyped(null, '1+1')).toBe('');
  });

  test('parseBedrooms splits the typed text into a count and the text', () => {
    expect(parseBedrooms('1+1')).toEqual({ count: 1, text: '1+1' });
    expect(parseBedrooms('2')).toEqual({ count: 2, text: '2' });
    expect(parseBedrooms('')).toEqual({ count: null, text: '' });
    expect(Number.isNaN(parseBedrooms('1+').count)).toBe(true);
  });

  test('1+1 keeps its text and counts one bedroom: not 2, not 11', () => {
    const r = readPropertyInput({ propertyType: 'Condo', layoutLabel: 'TYPE A 1+1', bedrooms: '1+1', bathrooms: '1', builtUpSqft: '500' });
    expect(r.problems).toEqual([]);
    expect(r.value.bedrooms).toBe(1);
    expect(r.value.bedroomsText).toBe('1+1');
  });

  test('a plain count keeps its own text, so 2 stays apart from 1+1', () => {
    const r = readPropertyInput({ bedrooms: '2', bathrooms: '1', builtUpSqft: '500' });
    expect(r.value.bedrooms).toBe(2);
    expect(r.value.bedroomsText).toBe('2');
  });

  test('a half-typed count is refused on Bedrooms', () => {
    const r = readPropertyInput({ bedrooms: '1+', bathrooms: '1', builtUpSqft: '500' });
    expect(r.problems.map((p) => p.field)).toEqual(['Bedrooms']);
  });

  test('the text is a shared field, stored on the project and the SO', () => {
    expect(SHARED_FIELDS.find((f) => f.key === 'bedroomsText')).toEqual({ key: 'bedroomsText', project: 'bedrooms_text', so: 'bedrooms_text', kind: 'text' });
  });
});
