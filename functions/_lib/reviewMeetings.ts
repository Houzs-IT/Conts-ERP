/** What the meeting rooms service answers the review sign-ins (meetingsHub.ts meetingsFetch branches here with
 *  env.REVIEW): invented rooms and colleagues, and the meetings made in the review copy. No invitation or mail goes to
 *  anyone, and no video call is made. */
import { type Env, nowIso } from './db';
import { records, record, keep, nextNumber, keepFile, sendFile, answer } from './reviewStore';

type Body = Record<string, unknown>;
interface Meeting {
  id: number; title: string; start: string; end: string; roomId: number | null; organizer: string; bookedBy: string; attendees: string[]; notes: string | null;
  video: { type: string; url: string }; reminders: unknown; status: string; startedAt: string | null; endedAt: string | null; seriesId: string | null;
  createdIn: string; linkId: number | null; guest: null; guestEmails: string[];
  history: { at: string; who: string; text: string }[]; files: { id: number; file_name: string; size_bytes: number; mime_type: string }[];
}
const MEETING = 'meeting', ROOM = 'meeting-room', LINK = 'meeting-link', FILE = 'meeting-file';
export const SAMPLE_PEOPLE = [
  { key: 'rv-person-1', name: 'Sample Colleague', email: 'colleague1@example.com', company: 'The Conts', department: 'Operations' },
  { key: 'rv-person-2', name: 'Placeholder Teammate', email: 'colleague2@example.com', company: 'The Conts', department: 'Management' },
];
const no = (status: number, error: string) => answer({ error }, status);
const bodyOf = (init: RequestInit): Body => { try { return typeof init.body === 'string' ? JSON.parse(init.body) as Body : {}; } catch { return {}; } };
const all = async <T>(env: Env, kind: string) => (await records<T>(env, kind)).map(r => r.data);
const publicOf = ({ history: _, files: __, ...m }: Meeting) => m;

function meetingOf(b: Body, was: Partial<Meeting>): Partial<Meeting> {
  const pick = <T>(v: unknown, or: T) => (v === undefined ? or : v as T);
  return {
    title: String(pick(b.title, was.title ?? '')).trim().slice(0, 200), start: pick(b.start, was.start), end: pick(b.end, was.end), roomId: pick(b.roomId, was.roomId ?? null),
    organizer: pick(b.organizer, was.organizer), attendees: pick(b.attendees, was.attendees ?? []), notes: pick(b.notes, was.notes ?? null) || null,
    video: b.videoType === undefined ? was.video : { type: String(b.videoType), url: String(b.videoUrl ?? '') }, reminders: pick(b.reminders, was.reminders ?? null),
    guestEmails: pick(b.guestEmails, was.guestEmails ?? []),
  };
}

/** The room already taken for that time, answered as the service answers it. */
async function clash(env: Env, m: Partial<Meeting>, except?: number): Promise<Response | null> {
  if (!m.roomId) return null;
  const hit = (await all<Meeting>(env, MEETING)).find(x => x.id !== except && x.roomId === m.roomId && x.status !== 'cancelled' && x.status !== 'ended'
    && Date.parse(x.start) < Date.parse(String(m.end)) && Date.parse(x.end) > Date.parse(String(m.start)));
  return hit ? answer({ error: 'conflict', conflict: { room: { id: hit.id, title: hit.title, start: Date.parse(hit.start), end: Date.parse(hit.end), organizer: hit.organizer }, people: [], rules: [] },
    suggestTime: null, suggestRooms: [] }, 409) : null;
}

export async function reviewMeetings(env: Env, who: Record<string, string>, path: string, init: RequestInit = {}): Promise<Response> {
  const [route = '', search = ''] = path.split('?');
  const parts = route.split('/').filter(Boolean);
  const [head, id, sub, fileId] = parts;
  const method = init.method ?? 'GET';
  const me = who['X-Reporter-Id'] ?? '';
  const canManage = who['X-Can-Manage-Rooms'] === '1';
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
  if (head === 'rooms' || head === 'links') {
    const kind = head === 'rooms' ? ROOM : LINK;
    const was = id ? (await record<Body>(env, kind, id))?.data : null;
    if (id && !was) return no(404, 'not found');
    const n = was ? Number(id) : await nextNumber(env, kind);
    const fresh = kind === LINK && !was ? { code: `demo-${n}`, active: true, createdBy: me, createdIn: 'Conts', booked: 0, hosts: [] } : {};
    await keep(env, kind, String(n), me, { ...was, ...fresh, ...b, id: n, ...(kind === ROOM ? { closures: b.closures ?? was?.closures ?? [] } : {}) });
    return answer(was ? { ok: true, changed: 1, skipped: 0, meetError: null } : { id: n }, was ? 200 : 201);
  }
  if (head !== 'meetings') return no(404, 'not found');
  if (!id) {
    const made = meetingOf(b, { organizer: me, video: { type: 'none', url: '' } });
    if (!made.title) return no(400, 'Give the meeting a title.');
    if (!(Date.parse(String(made.end)) > Date.parse(String(made.start)))) return no(400, 'It has to end after it starts.');
    const taken = await clash(env, made);
    if (taken) return taken;
    const n = await nextNumber(env, MEETING);
    await keep(env, MEETING, String(n), me, { ...made, id: n, bookedBy: me, status: 'scheduled', startedAt: null, endedAt: null, seriesId: null, createdIn: 'Conts', linkId: null, guest: null,
      history: [{ at: nowIso(), who: me, text: 'booked' }], files: [] });
    return answer({ ids: [n], created: 1, skipped: 0, meetError: null }, 201);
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
      await keep(env, FILE, String(n), me, { meeting: m.id });
      files.push({ id: n, file_name: f.name, size_bytes: f.size, mime_type: f.type });
    }
    await save({ files }, 'added files');
    return answer({ ok: true }, 201);
  }
  if (sub === 'cancel') { await save({ status: 'cancelled' }, 'cancelled'); return answer({ ok: true }); }
  if (sub === 'start') { await save({ status: 'live', startedAt: nowIso() }, 'started'); return answer({ ok: true }); }
  if (sub === 'end') { await save({ status: 'ended', endedAt: nowIso(), end: nowIso() }, 'ended'); return answer({ ok: true }); }
  const next = meetingOf(b, m);
  const taken = await clash(env, { ...m, ...next }, m.id);
  if (taken) return taken;
  await save(next, 'changed');
  return answer({ changed: 1, skipped: 0, meetError: null });
}
