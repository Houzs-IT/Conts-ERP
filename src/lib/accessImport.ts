/** Plans which access items to add from a StreamHost export (Pass key page, "Import from file").
 *  It runs in the browser, only ever adds what a unit lacks, and never puts a code in a message. */

export type ImportField = 'building' | 'unit' | 'mainDoor' | 'mailbox' | 'mailboxNo' | 'lockbox' | 'wifiName' | 'wifiPassword';
export type Mapping = Partial<Record<ImportField, number>>;

export const IMPORT_FIELDS: { field: ImportField; label: string; headers: string[] }[] = [
  { field: 'building', label: 'Building', headers: ['building', 'buildingname', 'property', 'propertyname'] },
  { field: 'unit', label: 'Unit', headers: ['unit', 'unitname', 'unitno', 'unitnumber'] },
  { field: 'mainDoor', label: 'Main door code', headers: ['maindoorpasscode', 'maindoor', 'maindoorpass', 'passcode', 'passcode1'] },
  { field: 'mailbox', label: 'Mailbox code', headers: ['mailboxpasscode', 'mailboxpass', 'mailboxpassword', 'mailbox'] },
  { field: 'mailboxNo', label: 'Mailbox number', headers: ['mailboxno', 'mailboxnumber'] },
  { field: 'lockbox', label: 'Lockbox code', headers: ['maindoorpasscode2', 'maindoor2', 'maindoorpass2', 'passcode2', 'lockboxpasscode', 'lockbox'] },
  { field: 'wifiName', label: 'Wi-Fi name', headers: ['wifiusername', 'wifiuser', 'wifiname', 'wifissid', 'ssid'] },
  { field: 'wifiPassword', label: 'Wi-Fi password', headers: ['wifipassword', 'wifipass', 'wifipasscode'] },
];

export interface ImportUnit { id: string; unitNumber: string; propertyName: string }
export interface ExistingAccess { unitId?: string; kind: string; label: string; secret: string }
export interface NewAccess { unitId: string; kind: string; label: string; secret: string; instruction: string; rotatesAfterStay: false }
export interface PlannedItem {
  key: string; unitId: string; unitNumber: string; buildingName: string;
  what: string; secret: string; warning: string | null; body: NewAccess;
  /** False when the unit already has other access items, so someone may have left this one out on purpose. */
  preselected: boolean;
}
export interface SkippedRow { row: number; unit: string; reason: string }
export interface ImportPlan { items: PlannedItem[]; skipped: SkippedRow[]; unitsInFile: number; alreadyRecorded: number }

const compact = (text: unknown) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function guessMapping(header: unknown[]): Mapping {
  const names = header.map(compact);
  const mapping: Mapping = {};
  for (const { field, headers } of IMPORT_FIELDS) {
    const column = headers.map(h => names.indexOf(h)).find(i => i >= 0);
    if (column !== undefined) mapping[field] = column;
  }
  return mapping;
}

/** The header is the top row with the most columns we know, then the most filled cells, so a title above it is passed over. */
export function splitHeader(grid: unknown[][]): { header: string[]; rows: unknown[][]; firstRow: number } {
  const scores = grid.slice(0, 10).map(row => {
    const cells = Array.from(row);
    return Object.keys(guessMapping(cells)).length * 1000 + cells.filter(cell => String(cell ?? '').trim()).length;
  });
  const at = Math.max(0, scores.indexOf(Math.max(...scores)));
  return { header: Array.from(grid[at] ?? [], cell => String(cell ?? '').trim()), rows: grid.slice(at + 1), firstRow: at + 2 };
}

/** "A11-05" and "A - 11-05" are the same unit. */
const unitKey = (text: unknown) => String(text ?? '').toUpperCase().replace(/\s+/g, '').replace(/^([A-Z]+)(?=\d)/, '$1-');
const words = (text: unknown) => String(text ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** StreamHost says "Embassy" where the unit list says "SKYLINE EMBASSY": every word of the file's name must be there. */
const sameBuilding = (inFile: unknown, ours: string) => { const known = new Set(words(ours)); return words(inFile).every(w => known.has(w)); };

/** Exports write ="0123" or '0123 so a spreadsheet keeps the leading zero. */
const clean = (cell: unknown) => String(cell ?? '').trim().replace(/^="(.*)"$/, '$1').replace(/^'(?=[^']*$)/, '').trim();
const isBlank = (text: string) => /^(-+|n\/?a|nil|none|no|tbc)?$/i.test(text);

const MAIN_DOOR_KINDS = ['smartlock_pin', 'main_door_key', 'smartlock_key', 'room_key', 'smart_lock'];

interface Candidate { what: string; kind: string; label: string; secret: string; instruction: string; asNumber: boolean; needsDigit: boolean; hasKinds: string[] }

function candidates(cell: (field: ImportField) => unknown): Candidate[] {
  const mailboxNo = clean(cell('mailboxNo'));
  const wifiName = clean(cell('wifiName'));
  const code = (field: ImportField) => ({ secret: clean(cell(field)), asNumber: typeof cell(field) === 'number' });
  return [
    { what: 'Main door code', kind: 'smartlock_pin', label: 'Main door', instruction: 'Enter the PIN on the main door keypad.', needsDigit: true, hasKinds: MAIN_DOOR_KINDS, ...code('mainDoor') },
    { what: 'Mailbox code', kind: 'mailbox_pin', label: isBlank(mailboxNo) ? 'Mailbox' : /mailbox/i.test(mailboxNo) ? mailboxNo : `Mailbox no. ${mailboxNo}`, instruction: 'Open the mailbox with this code. The lockbox is inside.', needsDigit: true, hasKinds: ['mailbox_pin'], ...code('mailbox') },
    { what: 'Lockbox code', kind: 'lockbox_pin', label: 'Lockbox (inside mailbox)', instruction: 'Open the mailbox first, then open the lockbox inside it with this code.', needsDigit: true, hasKinds: ['lockbox_pin', 'key_box'], ...code('lockbox') },
    { what: `Wi-Fi${isBlank(wifiName) ? '' : ` ${wifiName}`}`, kind: 'wifi', label: isBlank(wifiName) ? '' : wifiName, instruction: 'Connect to this Wi-Fi network with the password.', needsDigit: false, hasKinds: ['wifi'], ...code('wifiPassword') },
  ];
}

function problemWith(c: Candidate): string | null {
  if (c.needsDigit && !/\d/.test(c.secret)) return `${c.what} in the file is not a code.`;
  if (c.kind === 'wifi' && !c.label) return 'Wi-Fi password without a network name.';
  if (c.secret.length > 200 || c.label.length > 120) return `${c.kind === 'wifi' ? 'Wi-Fi' : c.what} is too long to save.`;
  return null;
}

function warningFor(c: Candidate): string | null {
  if (c.asNumber) return 'Stored as a number in the file: a 0 at the front may be missing.';
  if (c.needsDigit && c.secret.length > 12) return 'Longer than a usual code: check that the file has only the code here.';
  return null;
}

export function planImport(rows: unknown[][], mapping: Mapping, firstRow: number, units: ImportUnit[], existing: ExistingAccess[]): ImportPlan {
  const byNumber = new Map<string, ImportUnit[]>();
  for (const u of units) byNumber.set(unitKey(u.unitNumber), [...(byNumber.get(unitKey(u.unitNumber)) ?? []), u]);
  const access = new Map<string, ExistingAccess[]>();
  for (const e of existing) if (e.unitId) access.set(e.unitId, [...(access.get(e.unitId) ?? []), e]);

  const items = new Map<string, PlannedItem>();
  const clashes = new Set<string>();
  const skipped: SkippedRow[] = [];
  const seen = new Set<string>();
  let alreadyRecorded = 0;

  rows.forEach((row, index) => {
    const cell = (field: ImportField) => mapping[field] === undefined ? undefined : row[mapping[field]];
    const unitName = clean(cell('unit'));
    if (!unitName) return;
    const skip = (reason: string) => skipped.push({ row: firstRow + index, unit: unitName, reason });
    const buildingName = clean(cell('building'));
    const matches = (byNumber.get(unitKey(unitName)) ?? []).filter(u => sameBuilding(buildingName, u.propertyName));
    if (matches.length === 0) { skip(`No such unit in Property OS${buildingName ? ` under ${buildingName}` : ''}.`); return; }
    if (matches.length > 1) { skip('More than one building has this unit number. Choose the building column.'); return; }
    const [unit] = matches;
    seen.add(unit.id);
    const has = access.get(unit.id) ?? [];
    for (const c of candidates(cell)) {
      if (isBlank(c.secret)) continue;
      if (has.some(e => c.hasKinds.includes(e.kind) && e.secret)) { alreadyRecorded += 1; continue; }
      const problem = problemWith(c);
      if (problem) { skip(problem); continue; }
      const key = `${unit.id}:${c.kind}`;
      const earlier = items.get(key);
      if (earlier && (earlier.secret !== c.secret || earlier.body.label !== c.label)) { clashes.add(key); continue; }
      items.set(key, {
        key, unitId: unit.id, unitNumber: unit.unitNumber, buildingName: unit.propertyName, what: c.what, secret: c.secret,
        warning: warningFor(c),
        preselected: has.length === 0,
        body: { unitId: unit.id, kind: c.kind, label: c.label, secret: c.secret, instruction: c.instruction, rotatesAfterStay: false },
      });
    }
  });

  for (const key of clashes) {
    const item = items.get(key)!;
    items.delete(key);
    skipped.push({ row: 0, unit: item.unitNumber, reason: `${item.body.kind === 'wifi' ? 'Wi-Fi' : item.what} is in the file more than once with different values.` });
  }
  return { items: [...items.values()], skipped, unitsInFile: seen.size, alreadyRecorded };
}

/** Enough to compare with the source, without showing the code. */
export const maskedCode = (secret: string) => `${'•'.repeat(Math.min(secret.length, 10))} (${secret.length} character${secret.length === 1 ? '' : 's'})`;
