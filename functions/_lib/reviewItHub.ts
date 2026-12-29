/** What the IT desk answers the review sign-ins (itHub.ts hubFetch branches here with env.REVIEW): their own requests,
 *  kept in the review copy. Nothing reaches IT. */
import { type Env, nowIso } from './db';
import { records, record, keep, add, writing, nextNumber, keepFile, sendFile, answer } from './reviewStore';

interface Attachment { id: number; event_id: number; filename: string; mime: string; size: number }
interface Event { id: number; kind: string; author_kind: string; author_name: string; body: string | null; from_value: string | null; to_value: string | null; created_at: string; attachments: Attachment[] }
interface Ticket {
  code: string; type: string; priority: string; status: string; title: string; description: string; page_url: string | null; assignee_name: string | null;
  created_at: string; updated_at: string; unread: boolean; events: Event[];
}
const REQUEST = 'it-ticket', FILE = 'it-file';
const no = (status: number, error: string) => answer({ error }, status);
const word = (form: FormData | null, key: string) => String(form?.get(key) ?? '').trim();

async function eventOf(env: Env, owner: string, kind: string, name: string, body: string | null, form: FormData | null, to: string | null = null): Promise<Event> {
  const id = Date.now();
  const attachments: Attachment[] = [];
  for (const f of (form?.getAll('files') ?? []) as unknown as (File | string)[]) {
    if (typeof f === 'string' || !f.size) continue;
    const n = await nextNumber(env, FILE);
    await keepFile(env, `${FILE}/${n}`, await f.arrayBuffer(), f.type);
    await add(env, FILE, String(n), owner, { filename: f.name, mime: f.type });
    attachments.push({ id: n, event_id: id, filename: f.name, mime: f.type, size: f.size });
  }
  return { id, kind, author_kind: 'reporter', author_name: name, body, from_value: null, to_value: to, created_at: nowIso(), attachments };
}

export const reviewItHub = (env: Env, reporter: string, path: string, init: RequestInit = {}): Promise<Response> =>
  (init.method ?? 'GET') === 'GET' ? answerHub(env, reporter, path, init) : writing(env, tx => answerHub(tx, reporter, path, init));

async function answerHub(env: Env, reporter: string, path: string, init: RequestInit): Promise<Response> {
  const [route = '', search = ''] = path.split('?');
  const [head, code, step] = route.split('/').filter(Boolean);
  const method = init.method ?? 'GET';
  const form = init.body instanceof FormData ? init.body : null;
  if (head === 'attachments') {
    const r = await record<{ filename: string; mime: string }>(env, FILE, code ?? '');
    return r && r.owner === reporter ? sendFile(env, `${FILE}/${r.id}`, r.data.filename, r.data.mime) : no(404, 'not found');
  }
  if (head !== 'tickets') return no(404, 'not found');
  const own = async () => (await records<Ticket>(env, REQUEST, reporter)).map(r => r.data);
  if (!code) {
    if (method === 'POST') {
      const made = `RVW-${await nextNumber(env, REQUEST)}`;
      const at = nowIso();
      const ticket: Ticket = { code: made, type: word(form, 'type') || 'bug', priority: word(form, 'priority') || 'medium', status: 'open', title: word(form, 'title'),
        description: word(form, 'description'), page_url: word(form, 'page_url') || null, assignee_name: null, created_at: at, updated_at: at, unread: false,
        events: [await eventOf(env, reporter, 'created', word(form, 'reporter_name'), null, form)] };
      await add(env, REQUEST, made, reporter, ticket);
      return answer({ code: made, status: 'open', created_at: at }, 201);
    }
    const asked = new URLSearchParams(search).get('status')?.split(',');
    const tickets = (await own()).filter(t => !asked || asked.includes(t.status));
    return answer({ tickets: tickets.map(({ events: _, description: __, page_url: ___, ...t }) => t) });
  }
  if (code === 'unread-count') return answer({ unread: 0 });
  const found = await record<Ticket>(env, REQUEST, code);
  if (!found || found.owner !== reporter) return no(404, 'not found');
  const t = found.data;
  const save = (next: Partial<Ticket>) => keep(env, REQUEST, code, reporter, { ...t, ...next, updated_at: nowIso() });
  if (!step && method === 'GET') {
    const { events, unread: _, ...ticket } = t;
    return answer({ ticket, events });
  }
  if (!step && method === 'PATCH') {
    if (t.status !== 'open') return no(409, 'picked up');
    const change = JSON.parse(String(init.body ?? '{}')) as { title?: string; description?: string };
    await save({ title: change.title ?? t.title, description: change.description ?? t.description });
    return answer({ ok: true, code, updated_at: nowIso() });
  }
  if (step === 'replies') {
    const name = t.events[0]?.author_name ?? '';
    await save({ events: [...t.events, await eventOf(env, reporter, 'comment', name, word(form, 'body') || null, form)] });
    return answer({ ok: true, status: t.status });
  }
  if (step === 'confirm') {
    await save({ status: 'closed', events: [...t.events, await eventOf(env, reporter, 'status', t.events[0]?.author_name ?? '', null, null, 'closed')] });
    return answer({ ok: true, status: 'closed' });
  }
  return no(404, 'not found');
}
