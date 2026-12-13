import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { useToast } from '../components/Toast';
import { api, errorMessage } from '../lib/api';
import { dateTimeShort } from '../lib/format';
import { refreshNavCounts } from '../lib/navBadges';

/**
 * "AI actions waiting for your approval" (security review round 2, 14 Dec 2026). A high-risk AI action (delete,
 * cancel, money), and any email, meeting invitation or Mail Center reply going outside the company (the Connect rule),
 * is never done from the chat: the AI app only sends it here, and the person who
 * proposed it approves or rejects it, signed in as themselves (api/ai-connector/approvals). Every value is shown in
 * full; an expired one shows as expired and can no longer run.
 */
type Approval = {
  id: string; kind: string; status: 'waiting' | 'expired' | 'approved' | 'rejected' | 'failed' | 'running';
  action: string; actionId: string | null; target: string; request: string; summary: string;
  before: Record<string, unknown> | null; after: unknown; app: string;
  proposedAt: string; sentAt: string; expiresAt: string; decidedAt: string | null; result: string | null;
};

const when = (iso: string | null | undefined) => (iso ? dateTimeShort(iso) : '-');
const show = (v: unknown) => (v === undefined ? '(not shown)' : v === null || v === '' ? '(empty)' : typeof v === 'string' ? v : JSON.stringify(v, null, 1));
const STATUS: Record<Approval['status'], string> = {
  waiting: 'Waiting for you', expired: 'Expired: it can no longer run', approved: 'Approved and done', rejected: 'Rejected: nothing was changed',
  failed: 'Approved, but the ERP refused it', running: 'Running',
};

function Changes({ a }: { a: Approval }) {
  // An email, invitation or Mail Center reply: its whole summary (every recipient, the subject, the full text).
  if (a.kind !== 'change') return <li className="list-none -ml-5 whitespace-pre-wrap break-words text-ink">{a.summary}</li>;
  const method = a.request.split(' ')[0];
  if (method === 'DELETE') return <li>{a.target || 'The record'}: will be deleted</li>;
  if (Array.isArray(a.after)) return <li className="whitespace-pre-wrap break-words">New list: {show(a.after)}</li>;
  const after = a.after && typeof a.after === 'object' ? (a.after as Record<string, unknown>) : {};
  const keys = Object.keys(after);
  if (!keys.length) return <li>No fields: the action itself.</li>;
  return (
    <>
      {keys.map(k => (
        <li key={k} className="whitespace-pre-wrap break-words">
          <b className="text-ink">{k}</b>: {a.before ? show(a.before[k]) : 'none'} <span aria-label="becomes">→</span> {show(after[k])}
        </li>
      ))}
    </>
  );
}

export function AiApprovals() {
  const toast = useToast();
  const [rows, setRows] = useState<Approval[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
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
    setBusy(a.id);
    try {
      const r = await api.post<{ message: string }>(`/ai-connector/approvals/${encodeURIComponent(a.id)}`, { decision });
      toast({ tone: 'success', title: decision === 'approve' ? 'Approved' : 'Rejected', body: r.message });
    } catch (e) {
      toast({ tone: 'critical', title: decision === 'approve' ? 'Not done' : 'Not rejected', body: errorMessage(e) });
    } finally {
      setBusy(null);
      setTick(t => t + 1);
      void refreshNavCounts();
    }
  }, [busy, toast]);

  if (!rows && !error) return null;
  const waiting = (rows ?? []).filter(r => r.status === 'waiting');
  const rest = (rows ?? []).filter(r => r.status !== 'waiting');
  if (!error && !waiting.length && !rest.length) return null;

  const card = (a: Approval) => (
    <div key={a.id} className="py-3 border-0 border-t border-solid border-line first:border-t-0 flex flex-col gap-2 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-copy font-medium text-ink">{a.action}{a.target ? `: ${a.target}` : ''}</div>
          <div className="text-meta text-muted-ink">
            Proposed by you through {a.app} on {when(a.proposedAt)} · sent for approval {when(a.sentAt)} · {a.status === 'waiting' ? `expires ${when(a.expiresAt)}` : STATUS[a.status]}
            {a.decidedAt && a.status !== 'waiting' && a.status !== 'expired' ? ` (${when(a.decidedAt)})` : ''}
          </div>
          {a.request && <div className="text-meta text-muted-ink">{a.request}</div>}
        </div>
        {a.status === 'waiting' && (
          <div className="flex gap-2">
            <Button variant="primary" size="sm" loading={busy === a.id} disabled={!!busy} disabledReason="Working" onClick={() => void decide(a, 'approve')}>Approve</Button>
            <Button variant="secondary" size="sm" disabled={!!busy} disabledReason="Working" onClick={() => void decide(a, 'reject')}>Reject</Button>
          </div>
        )}
      </div>
      <ul className="m-0 pl-5 flex flex-col gap-1 text-copy text-muted-ink"><Changes a={a} /></ul>
      {a.result && a.status !== 'waiting' && <p className="m-0 text-meta text-muted-ink whitespace-pre-wrap break-words">{a.result}</p>}
    </div>
  );

  return (
    <section ref={ref} id="approvals" className="rounded-card border border-solid border-line bg-card p-4 sm:p-5 flex flex-col gap-3 min-w-0">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-[15px] font-semibold">AI actions waiting for your approval</h2>
        <p className="m-0 text-meta text-muted-ink">High-risk changes an AI app proposed for you, and anything it would send outside the company (emails, meeting invitations, Mail Center replies). Nothing was done in the chat; each runs only if you click Approve here, as you, within 24 hours. Check every value.</p>
      </div>
      {error && <div role="alert" className="rounded-control border border-solid border-danger-line bg-danger-bg text-danger text-copy p-3">{error}</div>}
      {waiting.length ? <div>{waiting.map(card)}</div> : <p className="m-0 text-copy text-muted-ink">Nothing is waiting.</p>}
      {rest.length > 0 && (
        <details>
          <summary className="text-meta text-muted-ink cursor-pointer">Earlier ({rest.length})</summary>
          <div>{rest.map(card)}</div>
        </details>
      )}
    </section>
  );
}
