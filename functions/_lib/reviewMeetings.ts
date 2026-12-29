/** What the meeting rooms service answers the review side (meetingsHub.ts meetingsFetch branches here with
 *  env.REVIEW): invented rooms and colleagues, and the meetings and guest booking links made in the review copy. No
 *  invitation or mail goes to anyone, and no video call is made. Rooms and links are stored in the shape the screens
 *  read (src/lib/meetings.ts, src/pages/meetings/guest-booking.ts). */
import { type Env, nowIso } from './db';
import { records, record, keep, add, writing, nextNumber, keepFile, sendFile, answer } from './reviewStore';
import { newGuestCode, newGuestToken } from './reviewGuest';

type Body = Record<string, unknown>;
interface Guest { name: string; phone: string; email: string; company: string }
interface Room {
  id: number; name: string; location: string; address: string; floor: string; seats: number; equipment: string[]; open_days: number[]; open_from: number; open_to: number;
  color: string; buffer_min: number; max_hours: number; advance_days: number; active: boolean; closures: { from: string; to: string; reason: string }[];
}
interface Link {
  id: number; code: string; name: string; rooms: number[]; length: number; days: number[]; from: number; to: number; until: string | null; hosts: string[];
  createdIn: string; active: boolean; createdBy: string; booked: number; audience: string;
}
interface Meeting {
  id: number; title: string; start: string; end: string; roomId: number | null; organizer: string; bookedBy: string; attendees: string[]; notes: string | null;
  video: { type: string; url: string }; reminders: unknown; status: string; startedAt: string | null; endedAt: string | null; seriesId: string | null;
  createdIn: string; linkId: number | null; guest: Guest | null; guestEmails: string[]; people?: number | null; token?: string;
  history: { at: string; who: string; text: string }[]; files: { id: number; file_name: string; size_bytes: number; mime_type: string }[];
}
const MEETING = 'meeting', ROOM = 'meeting-room', LINK = 'meeting-link', FILE = 'meeting-file';
export const SAMPLE_PEOPLE = [
  { key: 'rv-person-1', name: 'Sample Colleague', email: 'colleague1@example.com', company: 'The Conts', department: 'Operations' },
  { key: 'rv-person-2', name: 'Placeholder Teammate', email: 'colleague2@example.com', company: 'The Conts', department: 'Management' },
];
const no = (status: number, error: string) => answer({ error }, status);
const bodyOf = (init: RequestInit): Body => {
  try {
    const b: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    return b && typeof b === 'object' ? b as Body : {};
  } catch { return {}; }
};
const realDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(Date.parse(`${d}T00:00:00Z`) || 0).toISOString().slice(0, 10) === d;
const timed = (m: Partial<Meeting>) => Number.isFinite(Date.parse(String(m.start))) && Date.parse(String(m.end)) > Date.parse(String(m.start));
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const all = async <T>(env: Env, kind: string) => (await records<T>(env, kind)).map(r => r.data);
const publicOf = ({ history: _, files: __, token: ___, ...m }: Meeting) => m;

/** The room form's names for what is stored, over what the room already has. */
function roomOf(b: Body, was: Room | null, id: number): Room {
  const pick = <T>(sent: unknown, held: T | undefined, or: T): T => (sent === undefined ? held ?? or : sent as T);
  return {
    id, name: pick(b.name, was?.name, 'Room'), location: pick(b.location, was?.location, ''), address: pick(b.address, was?.address, ''), floor: pick(b.floor, was?.floor, ''),
    seats: pick(b.seats, was?.seats, 1), equipment: pick(b.equipment, was?.equipment, []), open_days: pick(b.days, was?.open_days, [1, 2, 3, 4, 5]),
    open_from: pick(b.openFrom, was?.open_from, 9), open_to: pick(b.openTo, was?.open_to, 18), color: pick(b.color, was?.color, '#0b8043'),
    buffer_min: pick(b.bufferMin, was?.buffer_min, 0), max_hours: pick(b.maxHours, was?.max_hours, 0), advance_days: pick(b.advanceDays, was?.advance_days, 0),
    active: pick(b.active, was?.active, true), closures: pick(b.closures, was?.closures, []),
  };
}

const MINUTE = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR, MY = 8 * HOUR, MOST_OCCURRENCES = 120;
/** Every start of a repeating meeting up to and including `until` (a Malaysia date). */
function startsOf(start: number, repeat: unknown, until: unknown): number[] {
  if (repeat !== 'daily' && repeat !== 'weekdays' && repeat !== 'weekly' && repeat !== 'monthly') return [start];
  const last = typeof until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(until) ? Date.parse(`${until}T23:59:59+08:00`) : start + 56 * DAY;
  const first = new Date(start + MY), out = [start];
  for (let i = 1; out.length < MOST_OCCURRENCES; i++) {
    let at = start + i * (repeat === 'weekly' ? 7 * DAY : DAY);
    if (repeat === 'monthly') {
      const d = new Date(start + MY);
      d.setUTCDate(1);
      d.setUTCMonth(first.getUTCMonth() + i);
      d.setUTCDate(first.getUTCDate());
      at = d.getTime() - MY;
    }
    if (at > last) break;
    // A month without that day, or a weekend for "every weekday", has none.
    if (repeat === 'monthly' && new Date(at + MY).getUTCDate() !== first.getUTCDate()) continue;
    if (repeat === 'weekdays' && [0, 6].includes(new Date(at + MY).getUTCDay())) continue;
    out.push(at);
  }
  return out;
}

function meetingOf(b: Body, was: Partial<Meeting>): Partial<Meeting> {
  const pick = <T>(v: unknown, or: T) => (v === undefined ? or : v as T);
  return {
    title: String(pick(b.title, was.title ?? '')).trim().slice(0, 200), start: pick(b.start, was.start), end: pick(b.end, was.end), roomId: pick(b.roomId, was.roomId ?? null),
    organizer: pick(b.organizer, was.organizer), attendees: listOf(pick(b.attendees, was.attendees)), notes: pick(b.notes, was.notes ?? null) || null,
    video: b.videoType === undefined ? was.video : { type: String(b.videoType), url: String(b.videoUrl ?? '') }, reminders: pick(b.reminders, was.reminders ?? null),
    guestEmails: listOf(pick(b.guestEmails, was.guestEmails)),
  };
}

const myDate = (ms: number) => new Date(ms + MY).toISOString().slice(0, 10);
const span = (hours: number) => `${hours} hour${hours === 1 ? '' : 's'}`;

/** What the time or the room's own settings do not allow. Staff may book outside the usual hours and over the seats,
 *  as the meeting screens say; a guest may not (guestRules). */
function rulesOf(room: Room | undefined, m: Partial<Meeting>): string[] {
  const start = Date.parse(String(m.start)), end = Date.parse(String(m.end));
  const out: string[] = [];
  if (end <= Date.now()) out.push('That time has already passed.');
  if (!room) return out;
  if (!room.active) out.push(`${room.name} is not in use.`);
  if (room.max_hours && end - start > room.max_hours * HOUR) out.push(`${room.name} can be booked for at most ${span(room.max_hours)} at a time.`);
  if (room.advance_days && start > Date.now() + room.advance_days * DAY) out.push(`${room.name} can be booked at most ${room.advance_days} days ahead.`);
  const closed = room.closures.find(c => c.from <= myDate(end - 1) && c.to >= myDate(start));
  if (closed) out.push(`${room.name} is closed then${closed.reason ? `: ${closed.reason}` : ''}.`);
  return out;
}

/** The same for a guest of a booking link: also the room's usual days and hours, its seats, and the link's own limits. */
function guestRules(room: Room, link: Link, m: Partial<Meeting>): string[] {
  const start = Date.parse(String(m.start)), end = Date.parse(String(m.end)), local = new Date(start + MY);
  const from = local.getUTCHours() + local.getUTCMinutes() / 60, to = from + (end - start) / HOUR;
  const out = rulesOf(room, m);
  if (start < Date.now() - 15 * MINUTE && end > Date.now()) out.push('That time has already started.');
  if (!room.open_days.includes(local.getUTCDay()) || !link.days.includes(local.getUTCDay()) || (link.until && myDate(start) > link.until)) out.push(`${room.name} is not open for booking that day.`);
  if (from < Math.max(room.open_from, link.from) || to > Math.min(room.open_to, link.to)) out.push(`${room.name} is open ${room.open_from}:00 to ${room.open_to}:00.`);
  if (end - start > link.length * MINUTE) out.push(`At most ${span(link.length / 60)} can be booked with this link.`);
  if ((m.people ?? 0) > room.seats) out.push(`${room.name} seats ${room.seats}.`);
  return out;
}

const holds = (x: Meeting, except: number[]) => !except.includes(x.id) && x.status !== 'cancelled' && x.status !== 'ended';
const meets = (x: Meeting, m: Partial<Meeting>, buffer = 0) => Date.parse(x.start) < Date.parse(String(m.end)) + buffer && Date.parse(x.end) + buffer > Date.parse(String(m.start));

/** Who already has the room for that time (with its free minutes between meetings), leaving out those in `except`. */
function taker(held: Meeting[], room: Room | undefined, m: Partial<Meeting>, except: number[] = []): Meeting | undefined {
  return room && held.find(x => holds(x, except) && x.roomId === room.id && meets(x, m, room.buffer_min * MINUTE));
}

/** Everything against booking `m`, in the shape the meeting screens read; null when nothing is. */
function clashOf(rooms: Room[], held: Meeting[], m: Partial<Meeting>, except: number[] = []) {
  const room = rooms.find(r => r.id === m.roomId);
  const shown = (x: Meeting) => ({ id: x.id, title: x.title, start: Date.parse(x.start), end: Date.parse(x.end) });
  const hit = taker(held, room, m, except);
  const people = [...new Set([m.organizer ?? '', ...(m.attendees ?? [])])].filter(Boolean).flatMap(key => {
    const x = held.find(y => holds(y, except) && meets(y, m) && (y.organizer === key || y.attendees.includes(key)));
    return x ? [{ key, meeting: shown(x) }] : [];
  });
  const rules = rulesOf(room, m);
  return hit || people.length || rules.length ? { room: hit ? { ...shown(hit), organizer: hit.organizer } : null, people, rules } : null;
}

/** Refused as the service refuses it, with the other rooms that would do. */
function conflictAnswer(rooms: Room[], held: Meeting[], m: Partial<Meeting>, conflict: NonNullable<ReturnType<typeof clashOf>>, except: number[] = []) {
  const suggestRooms = m.roomId ? rooms.filter(r => r.active && r.id !== m.roomId && !clashOf(rooms, held, { ...m, roomId: r.id }, except))
    .map(({ id, name, seats, floor, equipment }) => ({ id, name, seats, floor, equipment })) : [];
  return answer({ error: 'conflict', conflict, suggestTime: null, suggestRooms }, 409);
}

const booked = (made: Partial<Meeting>, id: number, who: string): Meeting => ({ ...made, id, bookedBy: who, status: 'scheduled', startedAt: null, endedAt: null,
  createdIn: 'Conts', history: [{ at: nowIso(), who, text: 'booked' }], files: [] } as unknown as Meeting);

/** The public side of a booking link (functions/api/public/meetings): no sign-in, only the link or the booking token. */
async function guest(env: Env, parts: string[], search: string, init: RequestInit): Promise<Response> {
  const [, kind, id = '', act] = parts;
  const meetings = () => all<Meeting>(env, MEETING);
  const rooms = async () => (await all<Room>(env, ROOM)).filter(r => r.active).sort((x, y) => x.id - y.id);
  const bookingOf = async (m: Meeting) => {
    const room = m.roomId ? (await record<Room>(env, ROOM, String(m.roomId)))?.data : null;
    return { code: `DEMO-${m.id}`, title: m.title, people: m.people ?? null, start: m.start, end: m.end, cancelled: m.status === 'cancelled',
      room: room ? { name: room.name, floor: room.floor, location: room.location } : null };
  };
  if (kind === 'bookings') {
    const m = (await meetings()).find(x => x.token === id);
    if (!m) return no(404, 'Booking not found.');
    if (act === 'cancel') await keep(env, MEETING, String(m.id), m.organizer, { ...m, status: 'cancelled', history: [...m.history, { at: nowIso(), who: 'guest', text: 'cancelled' }] });
    return answer(act === 'cancel' ? { ok: true } : { booking: await bookingOf(m) });
  }
  const link = (await all<Link>(env, LINK)).find(l => l.code === id);
  if (!link || !link.active || (link.until && new Date(Date.now() + MY).toISOString().slice(0, 10) > link.until)) return no(404, 'This booking link is not active.');
  if (act === 'day') {
    const day = new URLSearchParams(search).get('day') ?? '';
    if (!realDay(day)) return no(400, 'Pick a day.');
    const from = Date.parse(`${day}T00:00:00+08:00`), weekday = new Date(from + MY).getUTCDay(), held = await meetings();
    return answer({ day, open: true, rooms: (await rooms()).map(r => ({
      id: r.id, closed: r.closures.find(c => c.from <= day && day <= c.to)?.reason || (r.closures.some(c => c.from <= day && day <= c.to) || !r.open_days.includes(weekday) ? 'Closed' : null),
      from: r.open_from * 60, to: r.open_to * 60,
      busy: held.filter(m => m.roomId === r.id && m.status !== 'cancelled' && Date.parse(m.start) < from + DAY && Date.parse(m.end) > from).map(m => ({ start: m.start, end: m.end })),
    })) });
  }
  if (act !== 'book') {
    return answer({ link: { code: link.code, name: link.name, length: link.length, maxMinutes: link.length, days: link.days, from: link.from, to: link.to, until: link.until, audience: link.audience,
      rooms: (await rooms()).map(r => ({ id: r.id, name: r.name, seats: r.seats, location: r.location, floor: r.floor, equipment: r.equipment, openDays: r.open_days, openFrom: r.open_from, openTo: r.open_to, maxHours: r.max_hours })) },
      companies: [{ name: 'The Conts', departments: ['Operations', 'Management'] }] });
  }
  const b = bodyOf(init);
  const room = (await rooms()).find(r => r.id === Number(b.roomId));
  if (!room) return no(400, 'Pick a room.');
  if (!timed({ start: String(b.start), end: String(b.end) })) return no(400, 'It has to end after it starts.');
  const made = { title: String(b.title ?? '').trim().slice(0, 200) || 'Visit', start: String(b.start), end: String(b.end), roomId: room.id, organizer: link.createdBy, attendees: link.hosts,
    notes: null, video: { type: 'none', url: '' }, reminders: null, seriesId: null, linkId: link.id, guestEmails: [], people: Number(b.people) || null, token: await newGuestToken(env.SESSION_SECRET),
    guest: { name: String(b.name ?? ''), phone: String(b.phone ?? ''), email: String(b.email ?? ''), company: String(b.company ?? '') } };
  const [broken] = guestRules(room, link, made);
  if (broken) return no(400, broken);
  if (taker(await meetings(), room, made)) return no(409, 'That room has just been taken. Pick another time.');
  const n = await nextNumber(env, MEETING);
  const meeting = booked(made, n, 'guest');
  await add(env, MEETING, String(n), link.createdBy, meeting);
  await keep(env, LINK, String(link.id), link.createdBy, { ...link, booked: link.booked + 1 });
  return answer({ token: meeting.token, booking: await bookingOf(meeting) }, 201);
}

export const reviewMeetings = (env: Env, who: Record<string, string>, path: string, init: RequestInit = {}): Promise<Response> =>
  (init.method ?? 'GET') === 'GET' ? answerMeetings(env, who, path, init) : writing(env, tx => answerMeetings(tx, who, path, init));

async function answerMeetings(env: Env, who: Record<string, string>, path: string, init: RequestInit): Promise<Response> {
  const [route = '', search = ''] = path.split('?');
  const parts = route.split('/').filter(Boolean);
  const [head, id, sub, fileId] = parts;
  const method = init.method ?? 'GET';
  const me = who['X-Reporter-Id'] ?? '';
  const canManage = who['X-Can-Manage-Rooms'] === '1';
  if (head === 'public') return guest(env, parts, search, init);
  const b = bodyOf(init);
  const live = async () => (await all<Meeting>(env, MEETING)).filter(m => m.status !== 'cancelled');

  if (method === 'GET') {
    if (head === 'bootstrap') {
      const people = [{ key: me, name: who['X-Person-Name'] ?? '', email: who['X-Person-Email'] ?? '', company: who['X-Person-Company'] ?? '', department: who['X-Person-Department'] ?? '' }, ...SAMPLE_PEOPLE];
      return answer({ me, canManage, rooms: (await all<{ id: number }>(env, ROOM)).sort((x, y) => x.id - y.id), people, unread: 0, meetConnected: false });
    }
    if (head === 'unread') return answer({ unread: 0 });
    if (head === 'mine') return answer({ meetings: (await live()).filter(m => m.organizer === me || m.bookedBy === me || m.attendees.includes(me)).map(publicOf), notifications: [] });
    if (head === 'links') return answer({ links: (await all<{ id: number }>(env, LINK)).sort((x, y) => y.id - x.id), nextCursor: null });
    if (head === 'log') return answer({ log: (await all<Meeting>(env, MEETING)).flatMap(m => m.history.map(h => ({ ...h, text: `${h.text}: ${m.title}` }))).sort((x, y) => y.at.localeCompare(x.at)).slice(0, 100) });
    if (head === 'calendar') {
      const q = new URLSearchParams(search), from = Date.parse(q.get('from') ?? ''), to = Date.parse(q.get('to') ?? '');
      return answer({ meetings: (await live()).filter(m => Date.parse(m.start) < to && Date.parse(m.end) > from).map(publicOf) });
    }
  }
  if (head === 'notifications') return answer({ ok: true });
  if (head === 'meet-link') return no(400, 'The demo does not make video call links. Paste one instead.');
  if (head === 'rooms') {
    const was = id ? (await record<Room>(env, ROOM, id))?.data ?? null : null;
    if (id && !was) return no(404, 'not found');
    const n = was ? Number(id) : await nextNumber(env, ROOM);
    await (was ? keep : add)(env, ROOM, String(n), me, roomOf(b, was, n));
    return answer(was ? { ok: true } : { id: n }, was ? 200 : 201);
  }
  if (head === 'links') {
    const was = id ? (await record<Link>(env, LINK, id))?.data ?? null : null;
    if (id && !was) return no(404, 'not found');
    if (was) {
      await keep(env, LINK, id, was.createdBy, { ...was, active: b.active === undefined ? was.active : !!b.active });
      return answer({ ok: true });
    }
    const n = await nextNumber(env, LINK);
    const link: Link = { id: n, code: await newGuestCode(env.SESSION_SECRET), name: String(b.name ?? '').trim().slice(0, 120) || 'Booking link', rooms: [], length: 480, days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24,
      until: typeof b.until === 'string' ? b.until : null, hosts: Array.isArray(b.hosts) ? b.hosts.map(String) : [], audience: b.audience === 'staff' ? 'staff' : 'anyone',
      createdIn: 'Conts', active: true, createdBy: me, booked: 0 };
    await add(env, LINK, String(n), me, link);
    return answer({ id: n }, 201);
  }
  if (head !== 'meetings') return no(404, 'not found');
  const rooms = await all<Room>(env, ROOM);
  const noRoom = (m: Partial<Meeting>) => !!m.roomId && !rooms.some(r => r.id === m.roomId);
  if (!id) {
    const made = meetingOf(b, { organizer: me, video: { type: 'none', url: '' } });
    if (!made.title) return no(400, 'Give the meeting a title.');
    if (!timed(made)) return no(400, 'It has to end after it starts.');
    if (noRoom(made)) return no(400, 'Pick a room.');
    const length = Date.parse(String(made.end)) - Date.parse(String(made.start));
    const starts = startsOf(Date.parse(String(made.start)), b.repeat, b.repeatUntil), held = await all<Meeting>(env, MEETING);
    const ids: number[] = [];
    let n = await nextNumber(env, MEETING), seriesId: string | null = null, refused: Response | undefined;
    for (const at of starts) {
      const one = { ...made, start: new Date(at).toISOString(), end: new Date(at + length).toISOString() };
      // A repeat is not checked against itself; the occurrences never meet.
      const clash = clashOf(rooms, held, one);
      if (clash) { refused ??= conflictAnswer(rooms, held, one, clash); continue; }
      if (starts.length > 1) seriesId ??= `series-${n}`;
      await add(env, MEETING, String(n), me, booked({ ...one, seriesId, linkId: null, guest: null }, n, me));
      ids.push(n++);
    }
    if (!ids.length && refused) return refused;
    return answer({ ids, created: ids.length, skipped: starts.length - ids.length, meetError: null }, 201);
  }
  const found = await record<Meeting>(env, MEETING, id);
  if (!found) return no(404, 'That meeting is not there any more.');
  const m = found.data;
  if (method === 'GET' && sub === 'files' && fileId) {
    const f = m.files.find(x => x.id === Number(fileId));
    return f ? sendFile(env, `${FILE}/${f.id}`, f.file_name, f.mime_type) : no(404, 'not found');
  }
  if (method === 'GET') return answer({ meeting: publicOf(m), history: m.history, files: m.files });
  if (!canManage && m.organizer !== me && m.bookedBy !== me) return no(403, 'Only the organiser can change this meeting.');
  const save = (next: Partial<Meeting>, what: string) => keep(env, MEETING, id, found.owner, { ...m, ...next, history: [...m.history, { at: nowIso(), who: me, text: what }] });
  if (sub === 'files' && init.body instanceof FormData) {
    const files = [...m.files];
    for (const f of init.body.getAll('files') as unknown as File[]) {
      const n = await nextNumber(env, FILE);
      await keepFile(env, `${FILE}/${n}`, await f.arrayBuffer(), f.type);
      await add(env, FILE, String(n), me, { meeting: m.id });
      files.push({ id: n, file_name: f.name, size_bytes: f.size, mime_type: f.type });
    }
    await save({ files }, 'added files');
    return answer({ ok: true }, 201);
  }
  /** This meeting alone, or it and the later ones of its series. */
  const held = await all<Meeting>(env, MEETING);
  const targets = b.scope === 'following' && m.seriesId
    ? held.filter(x => x.seriesId === m.seriesId && Date.parse(x.start) >= Date.parse(m.start) && x.status === 'scheduled' && x.id !== m.id) : [];
  const also = (x: Meeting, next: Partial<Meeting>, what: string) => keep(env, MEETING, String(x.id), found.owner, { ...x, ...next, history: [...x.history, { at: nowIso(), who: me, text: what }] });
  if (sub === 'cancel') {
    for (const x of targets) await also(x, { status: 'cancelled' }, 'cancelled');
    await save({ status: 'cancelled' }, 'cancelled');
    return answer({ ok: true });
  }
  if (sub === 'start') { await save({ status: 'live', startedAt: nowIso() }, 'started'); return answer({ ok: true }); }
  if (sub === 'end') { await save({ status: 'ended', endedAt: nowIso(), end: nowIso() }, 'ended'); return answer({ ok: true }); }
  const next = meetingOf(b, m);
  const moving = [m.id, ...targets.map(x => x.id)];
  const after = { ...m, ...next };
  if (!timed(after)) return no(400, 'It has to end after it starts.');
  if (noRoom(after)) return no(400, 'Pick a room.');
  // A change of title or notes is not held to the booking rules.
  const rebooked = (['start', 'end', 'roomId', 'organizer', 'attendees'] as const).some(k => String(after[k]) !== String(m[k]));
  const clash = rebooked ? clashOf(rooms, held, after, moving) : null;
  if (clash) return conflictAnswer(rooms, held, after, clash, moving);
  await save(next, 'changed');
  // The later ones move by as much as this one did; one whose room is busy then keeps its time.
  const delta = Date.parse(String(next.start)) - Date.parse(m.start), length = Date.parse(String(next.end)) - Date.parse(String(next.start));
  let skipped = 0;
  for (const x of targets) {
    const at = Date.parse(x.start) + delta;
    const moved = { ...next, start: new Date(at).toISOString(), end: new Date(at + length).toISOString() };
    const busy = rebooked && clashOf(rooms, held, { ...x, ...moved }, moving);
    if (busy) skipped += 1;
    await also(x, busy ? { ...next, start: x.start, end: x.end } : moved, 'changed');
  }
  return answer({ changed: 1 + targets.length - skipped, skipped, meetError: null });
}
