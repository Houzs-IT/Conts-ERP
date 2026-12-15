import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { api, errorMessage } from '../lib/api';
import { dateTimeShort } from '../lib/format';
import { Empty, Section } from './AiConnectorSection';

type SwitchChange = { id: string; at: string; by: string; key: string; name: string; before: boolean; after: boolean; note: string };
type HistoryPage = { page: number; pageSize: number; total: number; changes: SwitchChange[] };

const onOff = (enabled: boolean) => (enabled ? 'On' : 'Off');
const TH = 'text-left text-meta font-semibold text-muted-ink py-2 pr-3';
const TD = 'text-copy text-ink py-2 pr-3 align-top';

/** "Change history": who turned which AI action switch on or off, newest first, 25 a page (the switch rows of the
 *  audit log, GET /api/ai-connector/admin/switch-history). `tick` reloads it after a change on the page. */
export function SwitchHistory({ tick }: { tick: number }) {
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.get<HistoryPage>(`/ai-connector/admin/switch-history?page=${page}`)
      .then(h => { if (live) { setHistory(h); setError(null); } })
      .catch(e => { if (live) setError(errorMessage(e, 'The change history could not load.')); });
    return () => { live = false; };
  }, [page, tick]);

  const pageCount = history ? Math.max(1, Math.ceil(history.total / history.pageSize)) : 1;
  return (
    <Section title="Change history" sub="Every AI action switch change, newest first: who, when, which switch, before and after.">
      {error && <div role="alert" className="rounded-control border border-solid border-danger-line bg-danger-bg text-danger text-copy p-3">{error}</div>}
      {!error && !history && <Empty>Loading…</Empty>}
      {history && history.changes.length === 0 && <Empty>No switch has been changed yet.</Empty>}
      {history && history.changes.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead className="border-0 border-b border-solid border-line">
              <tr><th className={TH}>When</th><th className={TH}>Who</th><th className={TH}>Switch</th><th className={TH}>Change</th></tr>
            </thead>
            <tbody>
              {history.changes.map(c => (
                <tr key={c.id} className="border-0 border-t border-solid border-line first:border-t-0">
                  <td className={`${TD} whitespace-nowrap text-muted-ink`}>{dateTimeShort(c.at)}</td>
                  <td className={TD}>{c.by}</td>
                  <td className={TD}>
                    {c.name}
                    {c.note && <span className="block text-meta text-muted-ink">{c.note}</span>}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {onOff(c.before)} → <span className={c.after ? 'font-semibold text-ink' : 'text-muted-ink'}>{onOff(c.after)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history && pageCount > 1 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-meta text-muted-ink">Page {history.page} of {pageCount}</span>
          <Button size="sm" disabled={page <= 1} disabledReason="This is the newest page" onClick={() => setPage(page - 1)}>Newer</Button>
          <Button size="sm" disabled={page >= pageCount} disabledReason="This is the oldest page" onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      )}
    </Section>
  );
}
