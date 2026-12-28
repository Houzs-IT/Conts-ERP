import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { PasswordField } from '../components/Field';
import { useToast } from '../components/Toast';
import { ApiFailure, api, errorMessage } from '../lib/api';
import { dateTimeShort } from '../lib/format';
import { afterRefusal, decidedLine, bulkApprovable, secretNotReady } from '../lib/aiApprovalRules';
import { refreshNavCounts } from '../lib/navBadges';

/**
 * "AI actions waiting for your approval" (security review round 2, 14 Dec 2026). A high-risk AI action (delete,
 * cancel, money), and any email, meeting invitation or Mail Center reply going outside the company (the Connect rule),
 * is never done from the chat: the AI app only sends it here, and the person who
 * proposed it approves or rejects it, signed in as themselves (api/ai-connector/approvals). Every value is shown in
 * full; an expired one shows as expired and can no longer run.
 */
type Message = { from?: string; to: string[]; cc?: string[]; bcc?: string[]; subject?: string; body: string; title?: string; start?: string; end?: string; attendees?: string[] };
type Approval = {
  id: string; kind: string; status: 'waiting' | 'expired' | 'approved' | 'rejected' | 'failed' | 'running';
  action: string; actionId: string | null; target: string; request: string;
  /** What else it does by itself, one sentence each. */
  also?: string[];
  /** An email, invitation or reply, field by field (never a free-text summary: independent review of 4ec5f9a7). */
  message: Message | null; outside: string[];
  /** A change: one row per field, as it is now and as it would be. */
  fields: { field: string; now: unknown; after: unknown }[] | null; list: unknown[] | null;
  /** The records it changes, worked out by a trial run that saved nothing; or why they could not be listed. */
  records?: { field: string; now: unknown; after: unknown }[] | null; recordsNote?: string | null;
  /** Whether this takes a row away, judged by the route (an archive or a cancel does too, not only a DELETE). */
  removes: boolean;
  /** A removal: what it takes away, and whether it can be found again in the ERP afterwards. */
  removal: { takes: string; permanent: boolean; afterwards: string } | null;
  /** A password, PIN or door code you type here. The AI never sent one, and Approve waits for it. */
  needsSecret: { kind: string; label: string; min: number; optional?: true } | null;
  /** Some text carries a hidden or control character: shown, never approvable. */
  unsafe: boolean; app: string;
  proposedAt: string; sentAt: string; expiresAt: string; decidedAt: string | null; result: string | null;
};

const when = (iso: string | null | undefined) => (iso ? dateTimeShort(iso) : '-');
const show = (v: unknown) => (v === undefined ? '(not shown)' : v === null || v === '' ? '(empty)' : typeof v === 'string' ? v : JSON.stringify(v, null, 1));


/** The rules the button follows, shared with src/lib/aiApprovalRules.ts so they are tested as themselves. */
export { secretNotReady, bulkApprovable };

/** A value as plain preformatted text in its own bordered box: its line breaks are its own, never a new label. */
function Val({ v, label }: { v: unknown; label: string }) {
  return (
    <pre aria-label={label} className="m-0 min-w-0 whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-ink rounded-control border border-solid border-line bg-page px-2 py-1">{show(v)}</pre>
  );
}

function Label({ children }: { children: string }) {
  return <dt className="text-meta font-semibold uppercase tracking-wide text-muted-ink">{children}</dt>;
}

function Recipients({ title, list, outside }: { title: string; list: string[] | undefined; outside: Set<string> }) {
  if (!list?.length) return null;
  return (
    <>
      <Label>{title}</Label>
      <dd className="m-0">
        <ul className="m-0 pl-5 flex flex-col gap-0.5">
          {list.map((a, i) => (
            <li key={`${i}-${a}`} className="break-all text-copy text-ink">
              <code>{a}</code>{outside.has(a.toLowerCase()) && <span className="ml-2 text-meta font-semibold text-danger">OUTSIDE the company</span>}
            </li>
          ))}
        </ul>
      </dd>
    </>
  );
}

function Details({ a }: { a: Approval }) {
  const out = new Set(a.outside.map(x => x.toLowerCase()));
  const m = a.message;
  if (m) {
    return (
      <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-2 items-start">
        {m.from !== undefined && <><Label>From</Label><dd className="m-0 break-all text-copy text-ink"><code>{m.from || '(the mailbox of the email)'}</code></dd></>}
        {m.title !== undefined && <><Label>Meeting</Label><dd className="m-0"><Val v={m.title} label="Meeting title" /></dd></>}
        {m.start !== undefined && <><Label>When</Label><dd className="m-0 text-copy text-ink">{m.start} to {m.end}</dd></>}
        <Recipients title={a.kind === 'meeting' ? 'Guests' : 'To'} list={m.to} outside={out} />
        <Recipients title="Cc" list={m.cc} outside={out} />
        <Recipients title="Bcc" list={m.bcc} outside={out} />
        <Recipients title="Colleagues" list={m.attendees} outside={out} />
        {m.subject !== undefined && <><Label>Subject</Label><dd className="m-0"><Val v={m.subject} label="Subject" /></dd></>}
        <Label>{a.kind === 'meeting' ? 'Notes' : 'Body'}</Label>
        <dd className="m-0"><Val v={m.body} label={a.kind === 'meeting' ? 'Notes' : 'Body'} /></dd>
      </dl>
    );
  }
  // A list that replaces another: the rows that go first, each by name, then the list that is saved.
  if (a.list && a.removal && a.fields?.length) return <div className="grid gap-3"><FieldRows rows={a.fields} />{newList(a.list)}</div>;
  if (a.list) return newList(a.list);
  const rows = a.fields ?? [];
  if (!rows.length) return <p className="m-0 text-copy text-muted-ink">There is nothing to fill in for this one.</p>;
  return <FieldRows rows={rows} />;
}

const newList = (list: unknown[]) => <dl className="m-0 grid gap-1"><Label>New list</Label><dd className="m-0"><Val v={list} label="New list" /></dd></dl>;

function FieldRows({ rows }: { rows: { field: string; now: unknown; after: unknown }[] }) {
  return (
    <table className="w-full table-fixed border-collapse text-copy">
      <thead>
        <tr className="text-left text-meta text-muted-ink">
          <th className="w-1/4 font-semibold pb-1">Field</th><th className="font-semibold pb-1 pl-2">Now</th><th className="font-semibold pb-1 pl-2">After</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${i}-${r.field}`} className="align-top">
            <td className="py-1 break-words text-ink">{r.field}</td>
            <td className="py-1 pl-2"><Val v={r.now} label={`${r.field} now`} /></td>
            <td className="py-1 pl-2"><Val v={r.after} label={`${r.field} after`} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** `showEmpty`: always shown, with an empty line (management's page shows its four sections in a fixed order). */
export function AiApprovals({ showEmpty = false }: { showEmpty?: boolean } = {}) {
  const toast = useToast();
  const [rows, setRows] = useState<Approval[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  /** What the person typed on each card that needs a password, PIN or door code. Kept in this component only: it is
   *  sent with that one Approve and never stored anywhere. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    api.get<{ data: Approval[] }>('/ai-connector/approvals')
      .then(r => { if (live) { setRows(r.data); setError(null); } })
      .catch(e => { if (live) setError(errorMessage(e, 'The AI actions could not load.')); });
    return () => { live = false; };
  }, [tick]);

  useEffect(() => {
    if (rows && new URLSearchParams(window.location.search).has('approvals')) ref.current?.scrollIntoView({ block: 'start' });
  }, [rows]);

  const decide = useCallback(async (a: Approval, decision: 'approve' | 'reject') => {
    if (busy) return; // one click at a time; the server claims it once as well
    const secret = typed[a.id] ?? '';
    if (decision === 'approve' && secretNotReady(a.needsSecret, secret)) return;
    setBusy(a.id);
    try {
      const r = await api.post<{ message: string; partly?: boolean }>(`/ai-connector/approvals/${encodeURIComponent(a.id)}`, {
        decision, ...(decision === 'approve' && a.needsSecret ? { secret } : {}),
      });
      toast({ tone: r.partly ? 'warning' : 'success', title: r.partly ? 'Partly done' : decision === 'approve' ? 'Approved' : 'Rejected', body: r.message });
    } catch (e) {
      toast({ tone: 'critical', title: decision !== 'approve' ? 'Not rejected' : e instanceof ApiFailure && (e.status === 0 || e.status >= 500) ? 'Check whether it was done' : 'Not done', body: errorMessage(e) });
    } finally {
      // The typed password, PIN or code is dropped as soon as the click is over, whatever the outcome.
      setTyped(t => { const { [a.id]: _gone, ...rest } = t; return rest; });
      setBusy(null);
      setTick(t => t + 1);
      void refreshNavCounts();
    }
  }, [busy, toast, typed]);

  if (!rows && !error && !showEmpty) return null;
  const waiting = (rows ?? []).filter(r => r.status === 'waiting');
  const rest = (rows ?? []).filter(r => r.status !== 'waiting');
  if (!error && !waiting.length && !rest.length && !showEmpty) return null;

  const card = (a: Approval) => {
    const secret = typed[a.id] ?? '';
    const notReady = a.status === 'waiting' ? secretNotReady(a.needsSecret, secret) : null;
    return (
    <div key={a.id} className="py-3 border-0 border-t border-solid border-line first:border-t-0 flex flex-col gap-2 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-copy font-medium text-ink break-words">{a.action}{a.target ? `: ${a.target}` : ''}</div>
          <div className="text-meta text-muted-ink">
            Proposed by you through {a.app} on {when(a.proposedAt)} · sent for approval {when(a.sentAt)} · {a.status === 'waiting' ? `expires ${when(a.expiresAt)}` : decidedLine(a.status, a.result)}
            {a.decidedAt && a.status !== 'waiting' && a.status !== 'expired' ? ` (${when(a.decidedAt)})` : ''}
          </div>
          {a.request && <div className="text-meta text-muted-ink">{a.request}</div>}
        </div>
        {a.status === 'waiting' && (
          <div className="flex gap-2">
            {!a.unsafe && (
              <Button
                variant="primary" size="sm" loading={busy === a.id} disabled={!!busy || !!notReady}
                disabledReason={notReady ?? 'Working'}
                onClick={() => void decide(a, 'approve')}
              >
                {a.removal ? 'Approve and remove' : 'Approve'}
              </Button>
            )}
            <Button variant="secondary" size="sm" disabled={!!busy} disabledReason="Working" onClick={() => void decide(a, 'reject')}>Reject</Button>
          </div>
        )}
      </div>
      {a.unsafe && <div role="alert" className="rounded-control border border-solid border-danger-line bg-danger-bg text-danger text-copy p-2">Some text in this action contains a hidden or control character that can make it look like something else. It cannot be approved here: Reject it, and do it in the ERP yourself.</div>}
      {a.removal && (
        <div className="rounded-control border border-solid border-danger-line bg-danger-bg p-3 flex flex-col gap-1">
          <div className="text-copy font-semibold text-danger">{a.status === 'waiting' ? 'This takes away' : a.status === 'approved' ? 'This took away' : 'This would have taken away'}: {a.removal.takes}</div>
          {a.status === 'waiting' && <div className="text-copy text-ink">{a.removal.afterwards}</div>}
          {a.status === 'waiting' && <div className="text-meta text-muted-ink">The record as it is now is below. It is read again when you click Approve: if it has changed or gone, nothing is done.</div>}
        </div>
      )}
      <Details a={a} />
      {a.status === 'waiting' && !!a.also?.length && (
        <div className="flex flex-col gap-0.5">
          <div className="text-copy font-semibold text-ink">What else happens</div>
          <ul className="m-0 pl-5 text-copy text-ink">{a.also.map(l => <li key={l}>{l}</li>)}</ul>
        </div>
      )}
      {!!a.records?.length && (
        <div className="flex flex-col gap-1 min-w-0">
          <div className="text-copy font-semibold text-ink">Records it changes</div>
          {a.status === 'waiting' && <div className="text-meta text-muted-ink">Worked out by a trial run that saved nothing. It is worked out again when you click Approve: if anything differs, nothing is done.</div>}
          <FieldRows rows={a.records} />
        </div>
      )}
      {a.recordsNote && <p className="m-0 text-copy text-ink">{a.recordsNote}</p>}
      {a.status === 'waiting' && a.needsSecret && (
        <div className="rounded-control border border-solid border-line bg-page p-3 flex flex-col gap-2 max-w-sm">
          <PasswordField
            label={a.needsSecret.label}
            value={secret}
            autoComplete="off"
            onChange={ev => setTyped(t => ({ ...t, [a.id]: ev.target.value }))}
            help={notReady ?? (a.needsSecret.optional ? 'Leave this empty to keep the one this record has now. Used for this one action and nothing else.' : 'Used for this one action and nothing else.')}
            error={secret && notReady ? notReady : undefined}
          />
          <p className="m-0 text-meta text-muted-ink">The AI app never sent this and never sees it. It is not kept on the waiting action, in the activity trail, or anywhere else.</p>
        </div>
      )}
      {a.status === 'failed' && <p className="m-0 text-copy text-ink whitespace-pre-wrap break-words">{afterRefusal(a.result)}</p>}
      {a.result && a.status === 'approved' && <p className="m-0 text-meta text-muted-ink whitespace-pre-wrap break-words">{a.result}</p>}
    </div>
    );
  };

  return (
    <section ref={ref} id="approvals" className="rounded-card border border-solid border-line bg-card p-4 sm:p-5 flex flex-col gap-3 min-w-0">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-[15px] font-semibold">AI actions waiting for your approval{waiting.length ? ` (${waiting.length})` : ''}</h2>
        <p className="m-0 text-meta text-muted-ink">High-risk changes an AI app proposed for you, and anything it would send outside the company (emails, meeting invitations, Mail Center replies). Nothing was done in the chat; each runs only if you click Approve here, as you, within 24 hours. Check every value.</p>
      </div>
      {error && <div role="alert" className="rounded-control border border-solid border-danger-line bg-danger-bg text-danger text-copy p-3">{error}</div>}
      {waiting.length ? <div>{waiting.map(card)}</div> : <p className="m-0 text-copy text-muted-ink">{rows || error ? 'Nothing is waiting for your approval.' : 'Loading…'}</p>}
      {rest.length > 0 && (
        <details>
          <summary className="text-meta text-muted-ink cursor-pointer">Earlier ({rest.length})</summary>
          <div>{rest.map(card)}</div>
        </details>
      )}
    </section>
  );
}
