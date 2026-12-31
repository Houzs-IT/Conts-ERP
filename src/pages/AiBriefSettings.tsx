import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { Select } from '../components/Select';
import { Switch } from '../components/Switch';
import { useToast } from '../components/Toast';
import { api, errorMessage } from '../lib/api';
import { dateTimeShort, plural } from '../lib/format';
import { useUnsavedWork } from '../lib/unsavedWork';

/**
 * System > AI Connector > "Morning brief & urgent alerts" (AI Connector round 4d, owner 26 Nov 2026). Each person opts
 * in for themselves (off by default): the brief's time (Malaysia time, on the half hour), weekdays or every day, and
 * urgent alerts. Both arrive as notices in the app, never by email; the brief's notice opens this page with ?brief=1,
 * which shows it. The alert rules are shown read-only; they live in one place on the server
 * (functions/_lib/mcpProactive.ts PROACTIVE_CONFIG). Everything is built AS the person, so it only ever shows what their
 * own ERP access allows.
 */

type Sub = { briefEnabled: boolean; briefTime: string; briefDays: 'weekdays' | 'daily'; alertsEnabled: boolean };
type Sent = { at: string; kind: string; items: number; status: string; note: string };
type Section = { title: string; count: number; lines: { text: string; link: string }[]; more: number };
type Brief = { title: string; sections: Section[]; gaps: Section[] | null; notes: string[] };
type Settings = { allowed: boolean; saved: boolean; subscription: Sub; thresholds: { label: string; value: string }[]; schedule: string; recent: Sent[] };

const TIMES = Array.from({ length: 33 }, (_, i) => {
  const m = 6 * 60 + i * 30; // 06:00 ... 22:00
  const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`;
  return { value: t, label: t };
});
const DAYS = [{ value: 'weekdays', label: 'Weekdays (Mon to Fri)' }, { value: 'daily', label: 'Every day' }];
const KIND: Record<string, string> = { brief: 'Morning brief', alert: 'Urgent alert' };
const ROW = 'flex flex-wrap items-center justify-between gap-3 py-3 border-0 border-t border-solid border-line';

function BriefSections({ sections }: { sections: Section[] }) {
  return sections.map(s => (
    <div key={s.title} className="border-0 border-t border-solid border-line pt-2">
      <div className="text-copy font-medium text-ink">{s.title}: {s.count}</div>
      {s.lines.length > 0 && (
        <ul className="m-0 mt-1 pl-5 flex flex-col gap-1 text-meta">
          {s.lines.map((l, i) => (
            <li key={i}>
              {l.link.startsWith('/') ? <Link to={l.link} className="underline">{l.text}</Link>
                : l.link ? <a href={l.link} className="underline">{l.text}</a> : l.text}
            </li>
          ))}
        </ul>
      )}
      {s.more > 0 && <p className="m-0 text-meta text-muted-ink">...and {s.more} more.</p>}
    </div>
  ));
}

export function AiBriefSettings() {
  const toast = useToast();
  const [data, setData] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Sub | null>(null);
  const [busy, setBusy] = useState<'' | 'save' | 'brief'>('');
  const [brief, setBrief] = useState<Brief | null>(null);
  const [params] = useSearchParams();
  const fromNotice = params.get('brief') === '1';

  const load = useCallback(async () => {
    try { setData(await api.get<Settings>('/ai-connector/brief')); setError(null); }
    catch (e) { setError(errorMessage(e, 'The settings could not load.')); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const showBrief = useCallback(async () => {
    setBusy('brief');
    try { setBrief(await api.get<Brief>('/ai-connector/brief/preview')); }
    catch (e) { toast({ tone: 'critical', title: 'No brief', body: errorMessage(e) }); }
    finally { setBusy(''); }
  }, [toast]);
  // Opened from the morning notice: show the brief straight away.
  const allowed = !!data?.allowed;
  useEffect(() => { if (fromNotice && allowed) void showBrief(); }, [fromNotice, allowed, showBrief]);

  const dirty = !!draft && !!data && (['briefEnabled', 'briefTime', 'briefDays', 'alertsEnabled'] as const).some(k => draft[k] !== data.subscription[k]);
  useUnsavedWork(dirty);
  if (error) return <section className="rounded-card border border-solid border-line bg-card p-4 sm:p-5 text-copy text-muted-ink">Morning brief: {error}</section>;
  if (!data || !data.allowed) return null;

  const sub = draft ?? data.subscription;
  const set = (patch: Partial<Sub>) => setDraft({ ...sub, ...patch });
  const save = async () => {
    setBusy('save');
    try { await api.put('/ai-connector/brief', sub); setDraft(null); await load(); toast({ tone: 'success', title: 'Settings saved' }); }
    catch (e) { toast({ tone: 'critical', title: 'Not saved', body: errorMessage(e) }); }
    finally { setBusy(''); }
  };

  return (
    <section className="rounded-card border border-solid border-line bg-card p-4 sm:p-5 flex flex-col gap-3 min-w-0">
      <div className="flex flex-col gap-1 min-w-0">
        <h2 className="m-0 text-[15px] font-semibold">Morning brief &amp; urgent alerts</h2>
        <p className="m-0 text-meta text-muted-ink">They arrive as notices in the app, not by email. Built as you, so they show only what your own ERP access allows.</p>
      </div>

      <div className={ROW}>
        <div className="min-w-0 flex-1 basis-[280px]">
          <div className="text-copy font-medium text-ink">Morning brief</div>
          <div className="text-meta text-muted-ink">What needs you today: your jobs, approvals, orders, maintenance and Mail Center, with counts and the first 5 linked. On Mondays it also lists the data gaps to fill.</div>
        </div>
        <Switch label="Morning brief" checked={sub.briefEnabled} disabled={!!busy} onChange={v => set({ briefEnabled: v })} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Select label="Time (Malaysia)" showLabel value={sub.briefTime} options={TIMES} disabled={!!busy} onChange={v => set({ briefTime: v })} />
        <Select label="Days" showLabel value={sub.briefDays} options={DAYS} disabled={!!busy} onChange={v => set({ briefDays: v === 'daily' ? 'daily' : 'weekdays' })} />
      </div>

      <div className={ROW}>
        <div className="min-w-0 flex-1 basis-[280px]">
          <div className="text-copy font-medium text-ink">Urgent alerts</div>
          <div className="text-meta text-muted-ink">A notice when something you can see becomes urgent. Each alert is shown to you once.</div>
        </div>
        <Switch label="Urgent alerts" checked={sub.alertsEnabled} disabled={!!busy} onChange={v => set({ alertsEnabled: v })} />
      </div>

      <div className="overflow-x-auto rounded-control border border-solid border-line">
        <table className="w-full border-collapse text-meta">
          <caption className="bg-page px-3 py-2 text-left font-semibold text-muted-ink">Alert rules (the same for everyone, read-only)</caption>
          <tbody>
            {data.thresholds.map(t => (
              <tr key={t.label} className="border-0 border-t border-solid border-line">
                <th scope="row" className="w-[38%] px-3 py-2 text-left align-top font-medium text-ink">{t.label}</th>
                <td className="px-3 py-2 align-top text-muted-ink">{t.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-meta text-muted-ink">{data.schedule}</p>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" loading={busy === 'save'} disabled={!!busy || !dirty} disabledReason={busy ? 'Working' : 'Nothing changed'}
          onClick={() => void save()}>Save</Button>
        <Button size="sm" loading={busy === 'brief'} disabled={!!busy} disabledReason="Working" onClick={() => void showBrief()}>Show my brief</Button>
      </div>

      {brief && (
        <div className="flex flex-col gap-2 rounded-control border border-solid border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-copy font-semibold">{brief.title}</span>
            <Button size="sm" variant="tertiary" onClick={() => setBrief(null)}>Close</Button>
          </div>
          {brief.sections.length ? <BriefSections sections={brief.sections} />
            : <p className="m-0 text-meta text-muted-ink">Nothing overdue or due in the next 3 days, and nothing waiting for you.</p>}
          {brief.gaps && (
            <>
              <div className="mt-2 text-copy font-semibold">Data gaps to fill</div>
              {brief.gaps.length ? <BriefSections sections={brief.gaps} /> : <p className="m-0 text-meta text-muted-ink">Nothing missing in the lists you can open.</p>}
            </>
          )}
          {brief.notes.map(n => <p key={n} className="m-0 text-caption text-muted-ink">{n}</p>)}
        </div>
      )}

      {data.recent.length > 0 && (
        <div className="border-0 border-t border-solid border-line pt-3">
          <div className="mb-1 text-meta font-semibold text-muted-ink">Your recent briefs and alerts</div>
          <ul className="m-0 pl-5 flex flex-col gap-1 text-meta text-muted-ink">
            {data.recent.map((r, i) => (
              <li key={`${r.at}-${i}`}>
                {dateTimeShort(r.at)} · {KIND[r.kind] ?? r.kind} · {r.status === 'failed' ? `not made${r.note ? ` (${r.note})` : ''}` : plural(r.items, 'item')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
