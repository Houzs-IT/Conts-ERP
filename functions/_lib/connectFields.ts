/**
 * Houzs Connect contact push — the pure parts (no DB, no fetch), so Node can load this
 * file for tests (type stripping only; no enums / parameter properties). The DB and HTTP
 * sides live in connect.ts, which re-exports everything here.
 *
 * Connect (chat.houzscentury.com) sends The Conts' guest WhatsApp templates. The ERP's only
 * job is to keep each guest's Connect contact (name + attributes) current, then name the
 * automation to fire. The template bodies + variable bindings live in Connect, not here.
 * See docs/superpowers/plans/2026-11-14-connect-guest-messaging.md and the integration spec.
 */

/** The hyphenated slug is the ONLY reliable company selector on the webhook. Omit it (or get it
 *  wrong) and every pushed contact falls into Houzs Century's list, not The Conts'. Never change. */
export const CONNECT_COMPANY_SLUG = 'the-conts';

/** Default Connect server if CONNECT_WEBHOOK_URL is unset (same idea as channexServer's fallback). */
export const CONNECT_DEFAULT_URL = 'https://chat.houzscentury.com';

/** The ten contact-field keys configured for The Conts in Connect. Values are all single-line
 *  strings; a template that doesn't reference a key simply ignores it. Keys must match exactly —
 *  a typo silently renders as "-" in the guest's message. */
export const CONNECT_FIELD_KEYS = [
  'unit_no', 'mailbox', 'mailbox_no', 'mailbox_passcode',
  'maindoor', 'maindoor2', 'wifi', 'wifi_username', 'checkin_date', 'checkout_date',
] as const;
export type ConnectFieldKey = typeof CONNECT_FIELD_KEYS[number];

/**
 * The one place the access_credentials `kind` → Connect field mapping lives, so it is trivial to
 * adjust once CS/ops confirm the ⚑ rows. Each entry pulls from one credential column:
 *   - `secret` = the code itself (door PIN, Wi-Fi password, mailbox passcode) — sensitive.
 *   - `label`  = the human name (SSID, mailbox number) — not sensitive.
 * For a given Connect key the FIRST matching credential (most recently updated — see the ORDER BY
 * in connect.ts) with a non-empty source value wins. `kinds` lists which credential kinds feed it;
 * the kind vocabulary is in functions/_lib/credentials.ts.
 */
export interface CredentialFieldMap { connectKey: ConnectFieldKey; source: 'secret' | 'label'; sensitive: boolean; kinds: readonly string[] }
export const CREDENTIAL_FIELD_MAP: readonly CredentialFieldMap[] = [
  { connectKey: 'wifi',             source: 'secret', sensitive: true,  kinds: ['wifi'] },
  { connectKey: 'wifi_username',    source: 'label',  sensitive: false, kinds: ['wifi'] },
  { connectKey: 'mailbox_passcode', source: 'secret', sensitive: true,  kinds: ['mailbox_pin'] },
  // "Mailbox" in the approved templates is the mailbox CODE ("Mailbox access: 1234"), not its name.
  { connectKey: 'mailbox',          source: 'secret', sensitive: true,  kinds: ['mailbox_pin'] },
  // ⚑ CS/ops to confirm for Regalia and Trion: where the locker number is kept.
  { connectKey: 'mailbox_no',       source: 'label',  sensitive: false, kinds: ['mailbox_pin', 'mailbox_key'] },
  // Main entry code: smart lock / PIN / key. First one found wins.
  { connectKey: 'maindoor',         source: 'secret', sensitive: true,  kinds: ['main_door_key', 'smartlock_pin', 'smartlock_key', 'room_key'] },
  // "Lockbox access" in the approved templates (CS, 24 Dec 2026). Never a card number.
  { connectKey: 'maindoor2',        source: 'secret', sensitive: true,  kinds: ['lockbox_pin'] },
] as const;

/** Connect collapses all whitespace to single spaces before sending (Meta rejects multi-line
 *  parameters), so every value is flattened here too: one line, trimmed, no tabs or newlines. */
export function singleLine(v: unknown): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

/** Dates are stored as ISO text (YYYY-MM-DD…). Connect does NO date formatting, so the ERP sends
 *  the exact string the message should show: dd/mm/yyyy (Nico's choice — zero-padded day and month,
 *  four-digit year, e.g. 15/11/2026, 05/01/2026). The one function to change if the copy wants another style. */
export function formatConnectDate(iso: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').slice(0, 10));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : singleLine(iso);
}

/** A sensitive value, masked for the preview surface: bullets only, no tail, so the operator can
 *  confirm a field is populated without the raw code appearing in the new UI. The clear value only
 *  ever travels server-side → Connect → the guest. */
export function maskSecret(clear: string): string {
  const n = Math.min(8, Math.max(2, clear.length));
  return '•'.repeat(n);
}

/**
 * The templates that may be sent, by their Connect automation name, with the fields each one shows the guest. A send
 * is refused when one of them is empty (the guest would get a blank door code) or when the stay is in another building
 * (the address and map link are written into the template). Add a building's templates here once its automations exist
 * in Connect.
 */
export interface ConnectTemplate {
  needs: readonly ConnectFieldKey[];
  /** The building's name exactly as the ERP stores it, any case. Exact, because "Skyline Embassy" is not Skyline KL. */
  building?: string;
  /** The only units this wording is right for (tower address, number of cards, a door code of its own). */
  onlyUnits?: readonly string[];
  /** Units of the building that have another template of the same kind. */
  exceptUnits?: readonly string[];
  /** Units that must not get it, with what staff should do instead. */
  notUnits?: Readonly<Record<string, string>>;
}

/** The fields each kind of wording shows. The order the guest sees them in is kept in Connect. */
const CHECKIN = ['unit_no', 'mailbox', 'maindoor2', 'wifi_username', 'wifi'] as const;
const CHECKIN_DOOR = [...CHECKIN, 'maindoor'] as const;
const CHECKOUT = ['unit_no', 'mailbox', 'maindoor2'] as const;
const FACILITIES = ['checkin_date', 'checkout_date'] as const;
const FACILITIES_UNIT = ['unit_no', ...FACILITIES] as const;
const LOCKER_CHECKIN = ['unit_no', 'mailbox_no', 'mailbox', 'wifi_username', 'wifi'] as const;
const LOCKER_CHECKIN_DOOR = [...LOCKER_CHECKIN, 'maindoor'] as const;
const LOCKER_CHECKOUT = ['unit_no', 'mailbox_no', 'mailbox'] as const;

/** Trion KL goes unit by unit (CS, Dec 2026). A unit on no list gets nothing until CS says which wording it needs. */
const TRION_A = ['A-11-06', 'A-29-02', 'A-32-02', 'A-35-03A', 'A-58-08'];
const TRION_B = ['B-31-01', 'B-31-02', 'B-32-02', 'B-56-05', 'B-56-06 (A)', 'B-56-06 (B)', 'B-57-06', 'B-61-06 (A)', 'B-61-06 (B)', 'B-64-10'];
const TRION_C = ['C-11-08', 'C-35-03', 'C-35-07'];
const TRION_C_DOOR = ['C-16-08', 'C-20-08'];
/** Continew: these two return 1 set of keys, every other unit 2. */
const CONTINEW_ONE_SET = ['B-16-05 (B)', 'B-17-05 (B)'];

export const CONNECT_TEMPLATES: Readonly<Record<string, ConnectTemplate>> = {
  'The Conts Check-in (Skyline KL)':   { needs: CHECKIN_DOOR, building: 'Skyline KL' },
  'The Conts Check-out (Skyline KL)':  { needs: CHECKOUT, building: 'Skyline KL',
    // B-31-15 has its own approved checkout text (theconts_skyline_checkout_b3115); it has no automation in Connect yet.
    notUnits: { 'B-31-15': 'B-31-15 returns 1 access card and this template says 2. Send its checkout message by hand for now.' } },
  'The Conts Facilities (Skyline KL)': { needs: FACILITIES, building: 'Skyline KL' },

  'The Conts Check-in (Agile)':   { needs: CHECKIN_DOOR, building: 'Agile Bukit Bintang' },
  'The Conts Check-out (Agile)':  { needs: CHECKOUT, building: 'Agile Bukit Bintang' },
  'The Conts Facilities (Agile)': { needs: FACILITIES_UNIT, building: 'Agile Bukit Bintang' },

  'The Conts Check-in (Arte)':   { needs: CHECKIN, building: 'Arte Mont Kiara' },
  'The Conts Check-out (Arte)':  { needs: CHECKOUT, building: 'Arte Mont Kiara' },
  'The Conts Facilities (Arte)': { needs: FACILITIES, building: 'Arte Mont Kiara' },

  'The Conts Check-in (Continew)':                     { needs: CHECKIN, building: 'Continew', exceptUnits: ['B-33-02'] },
  'The Conts Check-in (Continew, main door code)':     { needs: CHECKIN_DOOR, building: 'Continew', onlyUnits: ['B-33-02'] },
  'The Conts Check-out (Continew, 2 sets)':            { needs: CHECKOUT, building: 'Continew', exceptUnits: CONTINEW_ONE_SET },
  'The Conts Check-out (Continew, 1 set)':             { needs: CHECKOUT, building: 'Continew', onlyUnits: CONTINEW_ONE_SET },
  'The Conts Facilities (Continew)':                   { needs: [], building: 'Continew' },

  'The Conts Check-in (Lavile)':   { needs: CHECKIN, building: 'Lavile' },
  'The Conts Check-out (Lavile)':  { needs: CHECKOUT, building: 'Lavile' },
  'The Conts Facilities (Lavile)': { needs: FACILITIES, building: 'Lavile' },

  'The Conts Check-in (M Vertica)':   { needs: CHECKIN, building: 'M Vertica' },
  'The Conts Check-out (M Vertica)':  { needs: CHECKOUT, building: 'M Vertica' },
  'The Conts Facilities (M Vertica)': { needs: FACILITIES_UNIT, building: 'M Vertica' },

  'The Conts Check-in (Razak City)':   { needs: CHECKIN, building: 'RC' },
  'The Conts Check-out (Razak City)':  { needs: CHECKOUT, building: 'RC' },
  'The Conts Facilities (Razak City)': { needs: FACILITIES_UNIT, building: 'RC' },

  'The Conts Check-in (Star Residences)':   { needs: CHECKIN_DOOR, building: 'Star Residences One' },
  'The Conts Check-out (Star Residences)':  { needs: CHECKOUT, building: 'Star Residences One' },
  'The Conts Facilities (Star Residences)': { needs: FACILITIES, building: 'Star Residences One' },

  'The Conts Check-in (UNO)':   { needs: CHECKIN, building: 'Uno' },
  'The Conts Check-out (UNO)':  { needs: CHECKOUT, building: 'Uno' },
  'The Conts Facilities (UNO)': { needs: FACILITIES_UNIT, building: 'Uno' },

  'The Conts Check-in (Trion Tower A)':                   { needs: LOCKER_CHECKIN, building: 'Trion KL', onlyUnits: TRION_A },
  'The Conts Check-in (Trion Tower B)':                   { needs: LOCKER_CHECKIN, building: 'Trion KL', onlyUnits: TRION_B },
  'The Conts Check-in (Trion Tower B, bedroom code)':     { needs: LOCKER_CHECKIN_DOOR, building: 'Trion KL', onlyUnits: ['B-13-11'] },
  'The Conts Check-in (Trion Tower B, smart lock)':       { needs: LOCKER_CHECKIN_DOOR, building: 'Trion KL', onlyUnits: ['B-52-05'] },
  'The Conts Check-in (Trion Tower C)':                   { needs: LOCKER_CHECKIN, building: 'Trion KL', onlyUnits: TRION_C },
  'The Conts Check-in (Trion Tower C, unit code)':        { needs: LOCKER_CHECKIN_DOOR, building: 'Trion KL', onlyUnits: TRION_C_DOOR },
  'The Conts Check-out (Trion, 1 set)':  { needs: LOCKER_CHECKOUT, building: 'Trion KL', onlyUnits: ['B-56-06 (B)', 'B-61-06 (B)'] },
  'The Conts Check-out (Trion, 2 sets)': { needs: LOCKER_CHECKOUT, building: 'Trion KL', onlyUnits: ['B-56-06 (A)', 'B-61-06 (A)'] },
  'The Conts Check-out (Trion, 3 sets)': { needs: LOCKER_CHECKOUT, building: 'Trion KL',
    onlyUnits: ['A-11-06', 'A-29-02', 'A-32-02', 'A-35-03A', 'B-13-11', 'B-31-01', 'B-31-02', 'B-32-02', 'C-11-08'] },
  'The Conts Check-out (Trion, 4 sets)': { needs: LOCKER_CHECKOUT, building: 'Trion KL',
    onlyUnits: ['A-58-08', 'B-52-05', 'B-56-05', 'B-57-06', 'B-64-10', 'C-16-08', 'C-20-08', 'C-35-03', 'C-35-07'] },
  'The Conts Facilities (Trion Tower A and B)': { needs: [], building: 'Trion KL', onlyUnits: [...TRION_A, ...TRION_B, 'B-13-11', 'B-52-05'] },
  'The Conts Facilities (Trion Tower C)':       { needs: FACILITIES_UNIT, building: 'Trion KL', onlyUnits: [...TRION_C, ...TRION_C_DOOR] },

  'The Conts Quiet Hours': { needs: ['unit_no'] },
};

/** Letter case and spacing never decide which template a stay gets. */
const plain = (v: string | undefined) => singleLine(v).toUpperCase();
const sameBuilding = (t: ConnectTemplate, a: AssembledContact) => !t.building || plain(t.building) === plain(a.building);
function unitFits(t: ConnectTemplate, a: AssembledContact): boolean {
  const unit = plain(a.attributes.unit_no);
  const listed = (units: readonly string[]) => units.some(u => plain(u) === unit);
  return (!t.onlyUnits || listed(t.onlyUnits)) && !(t.exceptUnits && listed(t.exceptUnits));
}

/** The templates to offer for this stay: its own building's, in the wording for its unit. When the building goes unit
 *  by unit and this unit is on no list, all of them stay in the list, so the refusal tells staff why. */
export function templatesForStay(names: readonly string[], a: AssembledContact): string[] {
  const here = names.filter(n => !Object.hasOwn(CONNECT_TEMPLATES, n) || sameBuilding(CONNECT_TEMPLATES[n], a));
  const fitting = here.filter(n => !Object.hasOwn(CONNECT_TEMPLATES, n) || unitFits(CONNECT_TEMPLATES[n], a));
  const forBuilding = (list: string[]) => list.some(n => Object.hasOwn(CONNECT_TEMPLATES, n) && !!CONNECT_TEMPLATES[n].building);
  return forBuilding(here) && !forBuilding(fitting) ? here : fitting;
}

/** The field names as staff read them, for a refusal. */
const FIELD_WORDS: Record<ConnectFieldKey, string> = {
  unit_no: 'unit number', mailbox: 'mailbox code', mailbox_no: 'mailbox number', mailbox_passcode: 'mailbox passcode',
  maindoor: 'main door code', maindoor2: 'lockbox code', wifi: 'Wi-Fi password', wifi_username: 'Wi-Fi name',
  checkin_date: 'check-in date', checkout_date: 'checkout date',
};

/** Why this template must not go out for this stay, or null when it may. */
export function templateRefusal(automation: string, a: AssembledContact): string | null {
  const t = Object.hasOwn(CONNECT_TEMPLATES, automation) ? CONNECT_TEMPLATES[automation] : undefined;
  if (!t) return `"${automation}" is not a template the ERP can send yet.`;
  if (!sameBuilding(t, a)) return `This template is for ${t.building} only. This stay is at ${a.building || 'another building'}.`;
  const unit = a.attributes.unit_no || 'this unit';
  if (!unitFits(t, a)) return `This template is not the right one for ${unit}. Pick another one for the building; if none fits, ask CS which message ${unit} should get.`;
  const instead = Object.entries(t.notUnits ?? {}).find(([u]) => plain(u) === plain(unit))?.[1];
  if (instead) return instead;
  const empty = t.needs.filter(k => a.missing.includes(k)).map(k => FIELD_WORDS[k]);
  return empty.length ? `Not sent: the unit has no ${empty.join(', ')} for guests. Add it under Access on the unit, then send again.` : null;
}

/** Everything Connect should hold for this guest: every key, '' where this stay has no value. Connect merges what it
 *  gets into what it already has, so a key left out would keep the code of the guest's PREVIOUS unit. */
export function pushAttributes(attributes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(CONNECT_FIELD_KEYS.map(k => [k, attributes[k] ?? '']));
}

export interface ReservationRow { name: string | null; phone: string | null; unit_no: string | null; check_in: string | null; check_out: string | null; building?: string | null }
export interface CredentialRow { kind: string; label: string | null; secret: string | null }
export interface AssembledContact { name: string; phone: string; building: string; attributes: Record<string, string>; missing: ConnectFieldKey[] }

/**
 * Turn a reservation row + its guest-visible credential rows into the Connect push payload.
 * Only keys with a real value are included (an empty value renders as "-", so we leave it out).
 * With `mask` true, sensitive (`secret`-sourced) values are bulleted for the preview surface.
 * Pure: the DB read that feeds it is in connect.ts (assembleConnectContact).
 */
export function buildConnectAttributes(r: ReservationRow, creds: readonly CredentialRow[], opts: { mask?: boolean } = {}): AssembledContact {
  const attributes: Record<string, string> = {};
  const put = (key: ConnectFieldKey, raw: unknown, sensitive: boolean) => {
    const v = singleLine(raw);
    if (!v) return;
    attributes[key] = opts.mask && sensitive ? maskSecret(v) : v;
  };

  put('unit_no', r.unit_no, false);
  put('checkin_date', formatConnectDate(r.check_in), false);
  put('checkout_date', formatConnectDate(r.check_out), false);

  for (const m of CREDENTIAL_FIELD_MAP) {
    if (attributes[m.connectKey]) continue; // first match wins
    const hit = creds.find(c => m.kinds.includes(c.kind) && singleLine(m.source === 'secret' ? c.secret : c.label));
    if (hit) put(m.connectKey, m.source === 'secret' ? hit.secret : hit.label, m.sensitive);
  }

  return {
    name: singleLine(r.name),
    phone: singleLine(r.phone),
    building: singleLine(r.building),
    attributes,
    missing: CONNECT_FIELD_KEYS.filter(k => !(k in attributes)),
  };
}

/** Automation names the operator may pick from, supplied by the CONNECT_AUTOMATIONS env (JSON array
 *  or comma-separated). Kept out of code so the ~41 planned templates are configured, never hardcoded;
 *  empty means the UI offers a free-text automation name instead. */
export function connectAutomations(raw: string | undefined | null): string[] {
  const s = String(raw ?? '').trim();
  if (!s) return [];
  let list: unknown[] = [];
  if (s.startsWith('[')) { try { const p = JSON.parse(s); if (Array.isArray(p)) list = p; } catch { /* fall through to CSV */ } }
  if (!list.length) list = s.split(',');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) { const name = singleLine(x); if (name && !seen.has(name)) { seen.add(name); out.push(name); } }
  return out;
}

export interface ConnectResult { ok: boolean; status: number | null; body: unknown; triggered: string[]; error?: string }

/** What the push actually did, for recording as a message delivery_state. Connect answering 200 with
 *  an empty `triggered[]` means NOTHING was sent (no enabled automation matched the name) — a failed
 *  send, surfaced to the operator, exactly as Houzs Century's ERP treats it. Pure. */
export function connectDeliveryOutcome(r: ConnectResult, automation: string): { state: 'sent' | 'failed'; reason?: string } {
  const serverError = (() => {
    const e = (r.body as { error?: unknown } | null)?.error;
    return typeof e === 'string' && e.trim() ? e.trim() : null;
  })();
  if (r.status === null) return { state: 'failed', reason: 'Houzs Connect could not be reached. Try again in a moment.' };
  if (!r.ok) {
    if (r.status === 401 || r.status === 503) return { state: 'failed', reason: 'Houzs Connect is not set up yet (missing or wrong key). Ask IT.' };
    if (r.status === 400) return { state: 'failed', reason: serverError ?? 'Houzs Connect rejected the request.' };
    return { state: 'failed', reason: serverError ?? `Houzs Connect returned ${r.status}.` };
  }
  if (r.triggered.length === 0) return { state: 'failed', reason: `No template went out: the automation "${automation}" is not set up and enabled in Houzs Connect yet.` };
  return { state: 'sent' };
}
