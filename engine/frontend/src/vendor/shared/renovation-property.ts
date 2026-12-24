/* Customer and property information shared by a renovation sales order and its
   project (owner, 14 Oct 2026; migration 0112). Pure: no I/O. The browser keeps a
   byte-identical copy in frontend/src/vendor/shared (renovation-shared.canonical.test.ts).

   THE SAME FIELDS ON BOTH (owner, 14 Oct 2026, migration 0115): the SO and the
   project ask for exactly the fields in SHARED_FIELDS below, in that order, with
   the same labels and the same required ones (REQUIRED_FIELDS).

   THE TWO-WAY RULE (every field in SHARED_FIELDS, nothing else):
   - The project is the master record of the shared fields.
   - Saving a sales order that names a project writes the SO's values onto the
     project; an empty SO value never clears a project field.
   - Saving a project copies its values onto every linked sales order that is
     not cancelled, a signed renovation contract included (owner, 1 Nov 2026:
     both sides always hold the same values); an empty project value never
     clears an SO field.
   - Linking an existing SO from the project copies the SO into the project the
     same way as saving the SO.
   - A new SO opened from a project starts from the project's values. */

export interface PropertyValue {
  propertyType: string;
  layoutLabel: string;
  bedrooms: number | null;
  bedroomsText?: string;
  bathrooms: number | null;
  builtUpSqft: number | null;
  /** Landed only (owner, 5 Nov 2026). The quotation does not ask for these. */
  landAreaSqft?: number | null;
  /** As measured, like "22 x 75". */
  landSize?: string;
}

export interface SharedCustomerProperty extends PropertyValue {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  /** The salesperson: an employee id (scm.staff), '' when none. */
  salespersonId: string;
  address1: string;
  address2: string;
  state: string;
  city: string;
  postcode: string;
  country: string;
  salesLocation: string;
  /** The joined address, kept for whatever still reads the project's single address column. */
  siteAddress: string;
  building: string;
  unitNo: string;
}

export type SharedFieldKey = Exclude<keyof SharedCustomerProperty, 'siteAddress'>;
export type SharedFieldKind = 'text' | 'uuid' | 'int' | 'numeric';

/** Every field the SO and the project share, in form order, with where each side stores it. The two-way rule
    reads this list, so a field added here is synced both ways and a field not listed is not. */
export const SHARED_FIELDS: ReadonlyArray<{ key: SharedFieldKey; project: string; so: string; kind: SharedFieldKind }> = [
  { key: 'customerName', project: 'customer_name', so: 'debtor_name', kind: 'text' },
  { key: 'customerPhone', project: 'customer_phone', so: 'phone', kind: 'text' },
  { key: 'customerEmail', project: 'customer_email', so: 'email', kind: 'text' },
  { key: 'salespersonId', project: 'salesperson_staff_id', so: 'salesperson_id', kind: 'uuid' },
  { key: 'address1', project: 'address1', so: 'address1', kind: 'text' },
  { key: 'address2', project: 'address2', so: 'address2', kind: 'text' },
  { key: 'state', project: 'state', so: 'customer_state', kind: 'text' },
  { key: 'city', project: 'city', so: 'city', kind: 'text' },
  { key: 'postcode', project: 'postcode', so: 'postcode', kind: 'text' },
  { key: 'country', project: 'country', so: 'customer_country', kind: 'text' },
  { key: 'salesLocation', project: 'sales_location', so: 'sales_location', kind: 'text' },
  { key: 'building', project: 'building', so: 'building', kind: 'text' },
  { key: 'unitNo', project: 'unit_no', so: 'unit_no', kind: 'text' },
  { key: 'propertyType', project: 'property_type', so: 'property_type', kind: 'text' },
  { key: 'layoutLabel', project: 'layout_label', so: 'layout_label', kind: 'text' },
  { key: 'bedrooms', project: 'bedrooms', so: 'bedrooms', kind: 'int' },
  { key: 'bedroomsText', project: 'bedrooms_text', so: 'bedrooms_text', kind: 'text' },
  { key: 'bathrooms', project: 'bathrooms', so: 'bathrooms', kind: 'int' },
  { key: 'builtUpSqft', project: 'built_up_sqft', so: 'built_up_sqft', kind: 'numeric' },
  { key: 'landAreaSqft', project: 'land_area_sqft', so: 'land_area_sqft', kind: 'numeric' },
  { key: 'landSize', project: 'land_size', so: 'land_size', kind: 'text' },
];

/** The project columns migration 0115 adds (the rest were there before). */
export const STRUCTURED_PROJECT_COLUMNS: readonly string[] = ['salesperson_staff_id', 'address1', 'address2', 'state', 'city', 'postcode', 'country', 'sales_location'];

/** The same required fields on the SO and the project, by their form label. */
export const REQUIRED_FIELDS: readonly string[] = ['Customer name', 'Phone number', 'Address line 1', 'Address line 2', 'State', 'City', 'Postcode', 'Property type', 'Layout', 'Built-up sq ft'];

/** The project's single address text from the structured address: the lines, "postcode city", then the state. */
export function siteAddressFromParts(a: { address1?: string; address2?: string; postcode?: string; city?: string; state?: string }): string {
  const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return [t(a.address1), t(a.address2), [t(a.postcode), t(a.city)].filter(Boolean).join(' '), t(a.state)].filter(Boolean).join('\n');
}

/** A landed property also records its land. */
export function isLanded(propertyType: string | null | undefined): boolean {
  return /landed/i.test(propertyType ?? '');
}

export interface PropertyProblem { code: string; message: string; field: string }

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** A whole count 0..20, or null when blank; NaN when typed but not a valid count. */
export function parseCount(v: unknown): number | null {
  const s = text(v);
  if (s === '') return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n <= 20 ? n : Number.NaN;
}

// The count is the bedroom part only: "1+1" is one bedroom and a study, so its room sections make one bedroom.
export function parseBedrooms(v: unknown): { count: number | null; text: string } {
  const s = text(v);
  if (s === '') return { count: null, text: '' };
  const m = /^(\d{1,2})(?:\+(\d{1,2}))?$/.exec(s);
  if (!m || Number(m[1]) > 20 || Number(m[2] || 0) > 20) return { count: Number.NaN, text: '' };
  return { count: Number(m[1]), text: s };
}

// The count and its text are separate columns: a text left behind by an older count is not believed.
export function bedroomsAsTyped(count: number | null, typed: unknown): string {
  if (count === null) return '';
  const parsed = parseBedrooms(typed);
  return parsed.count === count ? parsed.text : String(count);
}

/** Square feet > 0 with at most 2 decimals (commas allowed), null when blank, NaN when invalid. */
export function parseSqft(v: unknown): number | null {
  const s = text(v).replace(/,/g, '');
  if (s === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return Number.NaN;
  const n = Number(s);
  return n > 0 && n < 100_000_000 ? n : Number.NaN;
}

/** Read the property fields from a request body; problems name every invalid value. */
export function readPropertyInput(raw: Record<string, unknown> | null | undefined): { value: PropertyValue; problems: PropertyProblem[] } {
  const b = raw ?? {};
  const problems: PropertyProblem[] = [];
  const bed = parseBedrooms(b.bedrooms);
  const bedrooms = bed.count;
  const bathrooms = parseCount(b.bathrooms);
  const builtUpSqft = parseSqft(b.builtUpSqft);
  const landAreaSqft = parseSqft(b.landAreaSqft);
  if (Number.isNaN(bedrooms)) problems.push({ code: 'bedrooms_invalid', message: 'Bedrooms must be a whole number from 0 to 20, or like 1+1.', field: 'Bedrooms' });
  if (Number.isNaN(bathrooms)) problems.push({ code: 'bathrooms_invalid', message: 'Bathrooms must be a whole number from 0 to 20.', field: 'Bathrooms' });
  if (Number.isNaN(builtUpSqft)) problems.push({ code: 'sqft_invalid', message: 'Built-up area must be a number of square feet above 0.', field: 'Built-up sq ft' });
  if (Number.isNaN(landAreaSqft)) problems.push({ code: 'land_area_invalid', message: 'Land area must be a number of square feet above 0.', field: 'Land area sq ft' });
  return {
    value: {
      propertyType: text(b.propertyType).slice(0, 80),
      layoutLabel: text(b.layoutLabel).slice(0, 80),
      bedrooms: Number.isNaN(bedrooms) ? null : bedrooms,
      bedroomsText: bed.text,
      bathrooms: Number.isNaN(bathrooms) ? null : bathrooms,
      builtUpSqft: Number.isNaN(builtUpSqft) ? null : builtUpSqft,
      landAreaSqft: Number.isNaN(landAreaSqft) ? null : landAreaSqft,
      landSize: text(b.landSize).slice(0, 40),
    },
    problems,
  };
}

// What a renovation sales order must carry before it is saved (not a draft): customer name, phone, address line 1,
// property type, layout, sq ft. A new record also needs address line 2, state, city and postcode, so an old
// record with blanks still saves. The project asks the same.
export function renoSoRequiredProblems(f: {
  customerName: string;
  phone: string;
  address1: string;
  address2?: string;
  state?: string;
  city?: string;
  postcode?: string;
  isNew?: boolean;
  property: PropertyValue;
}): PropertyProblem[] {
  const out: PropertyProblem[] = [];
  const need = (ok: boolean, field: string) => { if (!ok) out.push({ code: 'required_field', message: `${field} is required.`, field }); };
  need(f.customerName.trim() !== '', 'Customer name');
  need(f.phone.trim() !== '', 'Phone number');
  need(f.address1.trim() !== '', 'Address line 1');
  if (f.isNew) {
    need((f.address2 ?? '').trim() !== '', 'Address line 2');
    need((f.state ?? '').trim() !== '', 'State');
    need((f.city ?? '').trim() !== '', 'City');
    need((f.postcode ?? '').trim() !== '', 'Postcode');
  }
  need(f.property.propertyType.trim() !== '', 'Property type');
  /* A listed layout brings its bedroom and bathroom counts; "Others" is a typed name and its counts are typed too, as the
     sales order makes one room section per bedroom and bathroom from them. */
  need(f.property.layoutLabel.trim() !== '', 'Layout');
  if (f.isNew && f.property.layoutLabel.trim() !== '') {
    need(f.property.bedrooms !== null, 'Bedrooms');
    need(f.property.bathrooms !== null, 'Bathrooms');
  }
  need(f.property.builtUpSqft !== null, 'Built-up sq ft');
  if (isLanded(f.property.propertyType)) {
    need(f.property.landAreaSqft != null, 'Land area sq ft');
    need((f.property.landSize ?? '').trim() !== '', 'Land size');
  }
  return out;
}

/** The project's one-text site address from the SO's two address lines. */
export function siteAddressFromSo(address1: string | null | undefined, address2: string | null | undefined): string {
  return [text(address1), text(address2)].filter(Boolean).join('\n');
}

/** The SO's two address lines from the project's site address (first line, then the rest). */
export function soAddressFromSite(site: string | null | undefined): { address1: string; address2: string } {
  const lines = text(site).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return { address1: lines[0] ?? '', address2: lines.slice(1).join(', ') };
}

/** True when editing the project may still change this sales order (see the rule above). */
export function soOpenForProjectSync(so: { so_kind?: string | null; status: string; processing_date?: string | null; proceeded_at?: string | null }): boolean {
  if ((so.so_kind ?? 'STANDARD') !== 'STANDARD') return false;
  if (so.status !== 'DRAFT' && so.status !== 'CONFIRMED') return false;
  return !so.processing_date && !so.proceeded_at;
}

/** Room sections a layout gives, in order: Living hall, Bedroom 1..N, Bathroom 1..M, Common area. */
export function roomSectionHeadings(bedrooms: number, bathrooms: number): string[] {
  const n = (x: number) => (Number.isInteger(x) && x > 0 ? Math.min(x, 20) : 0);
  return [
    'Living hall',
    ...Array.from({ length: n(bedrooms) }, (_, i) => `Bedroom ${i + 1}`),
    ...Array.from({ length: n(bathrooms) }, (_, i) => `Bathroom ${i + 1}`),
    'Common area',
  ];
}

/** The room headings still missing from a document (compared without case or extra spaces), in layout order. */
export function missingRoomSections(existingHeadings: readonly string[], bedrooms: number, bathrooms: number): string[] {
  const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const have = new Set(existingHeadings.map(key));
  return roomSectionHeadings(bedrooms, bathrooms).filter((h) => !have.has(key(h)));
}

/** A renovation project's name (owner, 14 Oct 2026): Building + Unit ("Vista Harmoni B-8-2"), whichever is
    filled; the customer name when both are empty. The project code (RN-YYMM-NNN) stays the unique id. */
export function projectNameFrom(building: unknown, unitNo: unknown, customerName: unknown): string {
  const t = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
  return [t(building), t(unitNo)].filter(Boolean).join(' ') || t(customerName);
}

/** One room name as stored: trimmed, single spaces, at most 80 characters ('' when blank). */
export function cleanRoomName(v: unknown): string {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
}

/** An SO's ordered room list as stored: names cleaned, blanks and repeats (any case) dropped, at most 60. */
export function cleanRoomSections(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    const name = cleanRoomName(x);
    const k = name.toLowerCase();
    if (!name || seen.has(k)) continue;
    seen.add(k);
    out.push(name);
    if (out.length === 60) break;
  }
  return out;
}

/** The room list after the lines are placed: every room a line names is in the list (appended in line order). */
export function roomsWithLineRooms(sections: readonly string[], lineRooms: readonly string[]): string[] {
  return cleanRoomSections([...sections, ...lineRooms]);
}
