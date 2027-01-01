import PageHeader from '../components/PageHeader';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { DataTable, type Column } from '../components/DataTable';
import { useApi } from '../lib/useApi';
import { dateTime, humanize } from '../lib/format';

interface Row { id: string; at: string; what: string; channel: string; to: string; record: string | null; reason: string | null; tries: number; nextTry: string | null }

const WHAT: Record<string, string> = {
  'account.invited': 'Invitation to sign in', 'account.email_changed': 'Email address changed', 'account.password_changed': 'Password changed',
  'account.password_reset': 'Password reset link', 'owner.statement_ready': 'Owner statement', 'owner.unit_blocked': 'Unit blocked, to the owner',
  'ops.damage_reported': 'Damage report, to the owner',
};
const SENT_BY: Record<string, string> = { email: 'Email', whatsapp: 'WhatsApp', push: 'Phone alert', in_app: 'Notice in the system' };
const what = (r: Row) => WHAT[r.what] ?? humanize(r.what.replace(/\./g, '_'));
const next = (r: Row) => (r.nextTry ? `Next try ${dateTime(r.nextTry)}` : 'Not tried again');

const COLUMNS: Column<Row>[] = [
  { key: 'at', label: 'When', type: 'datetime', value: r => r.at, width: 150 },
  { key: 'what', label: 'Message', value: what, hideable: false, width: 200 },
  { key: 'record', label: 'About', value: r => r.record, width: 170 },
  { key: 'reason', label: 'Reason given', value: r => r.reason, width: 230,
    render: r => <span className="block whitespace-normal text-muted-ink [overflow-wrap:anywhere]">{r.reason ?? 'No reason was given'}</span> },
  { key: 'next', label: 'Next try', value: r => (r.nextTry ? dateTime(r.nextTry) : 'Not tried again'), width: 150 },
  { key: 'to', label: 'Sent to', value: r => r.to, width: 170 },
  { key: 'channel', label: 'Sent by', value: r => SENT_BY[r.channel] ?? r.channel, width: 110 },
  { key: 'tries', label: 'Tries', type: 'number', value: r => r.tries, width: 80 },
];

/** Emails and WhatsApp messages that did not go out: what the bell counts under "messages failed to send this week". */
export default function MessagesNotSentPage() {
  const list = useApi<{ days: number; total: number; data: Row[] }>('/system/messages-not-sent');
  const rows = list.data?.data ?? null;
  const more = rows && list.data!.total > rows.length;
  return (
    <>
      <PageHeader title="Messages not sent" sub="Emails and WhatsApp messages that did not go out in the last 7 days. Each is tried up to 5 times by itself; after that, send it again from its own screen."
        actions={<Button size="sm" variant="secondary" icon={<Icon name="RefreshCw" size="sm" />} loading={list.loading && !!rows} onClick={list.reload}>Refresh</Button>} />
      <DataTable<Row> id="system.messages-not-sent" noViews columns={COLUMNS} rows={rows} rowKey={r => r.id}
        loading={list.loading} error={list.error} onRetry={list.reload} noun={['message', 'messages']} exportName="messages-not-sent"
        renderCard={r => (
          <span className="flex flex-col gap-1">
            <span className="flex items-baseline justify-between gap-3">
              <b className="text-copy font-semibold">{what(r)}</b>
              <span className="flex-none text-meta text-muted-ink">{dateTime(r.at)}</span>
            </span>
            {r.record && <span className="text-copy">{r.record}</span>}
            <span className="text-copy text-danger [overflow-wrap:anywhere]">{r.reason ?? 'No reason was given'}</span>
            <span className="text-meta text-muted-ink">{SENT_BY[r.channel] ?? r.channel} to {r.to} · {next(r)}</span>
          </span>
        )}
        empty={{ title: 'Every message went out.', body: 'Emails and WhatsApp messages that fail show here for 7 days.', icon: 'CircleCheck' }}
        footer={more && <div className="px-[22px] max-md:px-4 py-3 text-meta text-muted-ink">The newest {rows.length} of {list.data!.total} are shown.</div>} />
    </>
  );
}
