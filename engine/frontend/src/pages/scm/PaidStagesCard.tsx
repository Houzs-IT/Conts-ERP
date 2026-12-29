/* Self-check: the renovation instalments the customer has paid in full with no invoice yet, and why each has none
   (owner, 29 Dec 2026; backend routes/renovation paid-stages). Here finance lets the system issue them by itself, and
   issues the ones nothing stops. The rest need somebody: a cancelled invoice, a credit note, a contract with no advance
   account, an invoice not in the books yet, or invoices held on the order. */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { retryUnlessClientError } from '../../lib/retryPolicy';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { userErrorText } from '../../lib/error-sentences';
import { useAuth } from '../../auth/AuthContext';
import { renoSend, useRenoMutation } from '../../lib/renovation/api';
import { issuedText, stageName, type IssuedInvoice } from '../../lib/renovation/autoBill';
import { fmtDate, fmtSen } from '../../vendor/shared/format';

interface Stage {
  soDocNo: string; projectName: string | null; seq: number; label: string; amountSen: number; invoiceDate: string;
  why: 'ready' | 'held' | 'no_account' | 'not_posted' | 'cancelled' | 'credit_note';
  /** The invoice `why` is about: the one cancelled, or the one not in the books. */
  docNo: string | null; heldBy: string | null; heldAt: string | null;
}
interface Left { soDocNo: string; reason: string; noTime: boolean }
interface Run { issued: IssuedInvoice[]; left: Left[] }

const cardStyle = {
  background: 'var(--c-paper)', border: '1px solid var(--c-line)',
  borderRadius: 10, padding: 'var(--space-4, 16px)',
} as const;
const good = 'var(--c-secondary-a)';
const bad = 'var(--c-festive-b)';
const small = { fontSize: 'var(--fs-13)' } as const;

function whyText(s: Stage): ReactNode {
  switch (s.why) {
    case 'ready': return 'Ready: nothing stops it.';
    case 'cancelled': return `Its invoice ${s.docNo ?? ''} was cancelled. If it is still due, press Bill on the order; if not, tick Hold invoices there.`;
    case 'credit_note': return 'The contract is now below what is invoiced: press Bill on the order to raise the credit note.';
    case 'not_posted': return `${s.docNo ?? 'An invoice'} on this contract is not in the books yet: press Book beside it on this page first.`;
    case 'no_account': return <>The contract has no advance account to post to. One from before go-live gets it in <Link to="/scm/ledger-setup">Ledger setup</Link>, under Renovation contracts at go-live.</>;
    case 'held': return `Held${s.heldBy ? ` by ${s.heldBy}` : ''}${s.heldAt ? ` on ${fmtDate(s.heldAt)}` : ''}.`;
  }
}

/* A run stops before the page would give up waiting and says what it did not reach, so it is asked again. */
const MAX_RUNS = 20;
async function issueAll(): Promise<Run> {
  const issued: IssuedInvoice[] = [];
  for (let n = 0; ; n += 1) {
    const r = await renoSend<Run>('/paid-stages/run', 'POST', {});
    issued.push(...r.issued);
    if (n >= MAX_RUNS || r.issued.length === 0 || !r.left.some((l) => l.noTime)) return { issued, left: r.left };
  }
}

/* Only the project and the reason wrap; a narrow screen scrolls the table sideways. */
const cell = { padding: '3px 16px 3px 0', whiteSpace: 'nowrap' } as const;
const amount = { ...cell, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } as const;
const project = { padding: '3px 16px 3px 0', minWidth: 110 } as const;
const reason = { padding: '3px 0', minWidth: 180 } as const;

function StageTable({ stages, label }: { stages: Stage[]; label: string }) {
  return (
    <div style={{ overflowX: 'auto', marginTop: 6 }}>
      <table aria-label={label} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-13)' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--c-line)' }}>
            <th style={cell}>Sales order</th><th style={project}>Project</th><th style={cell}>Instalment</th><th style={amount}>Amount</th><th style={cell}>Invoice date</th>
            <th style={reason}>Why it has no invoice</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={`${s.soDocNo}:${s.seq}`} style={{ borderBottom: '1px solid var(--c-line)', verticalAlign: 'top' }}>
              <td style={cell}><Link to={`/scm/sales-orders/${encodeURIComponent(s.soDocNo)}`}>{s.soDocNo}</Link></td>
              <td style={project}>{s.projectName ?? '—'}</td>
              <td style={cell}>{stageName(s)}</td>
              <td style={amount}>{fmtSen(s.amountSen)}</td>
              <td style={cell}>{fmtDate(s.invoiceDate)}</td>
              <td style={{ ...reason, color: s.why === 'ready' ? good : s.why === 'held' ? undefined : bad }}>{whyText(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const PaidStagesCard = () => {
  const { can } = useAuth();
  const mayPost = can('scm.payment_voucher.post');
  const list = useQuery({
    queryKey: ['reno', 'paid-stages'],
    queryFn: () => authedFetch<{ on: boolean; stages: Stage[] }>('/renovation/paid-stages'),
    enabled: mayPost,
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
  const askConfirm = useConfirm();
  const [run, setRun] = useState<Run | null>(null);
  const issue = useRenoMutation(issueAll);
  const flip = useRenoMutation((on: boolean) => renoSend<{ on: boolean }>('/paid-stages/auto', 'PUT', { on }));
  if (!mayPost) return null;

  const stages = list.data?.stages ?? [];
  const toBill = stages.filter((s) => s.why !== 'held');
  const held = stages.filter((s) => s.why === 'held');
  const ready = toBill.filter((s) => s.why === 'ready');
  const clean = list.data !== undefined && toBill.length === 0;
  const invoices = (n: number) => `${n} invoice${n === 1 ? '' : 's'}`;
  const readySen = ready.reduce((sum, s) => sum + s.amountSen, 0);

  const switchTo = async (on: boolean): Promise<void> => {
    if (on && !(await askConfirm({
      title: 'Let the system issue these invoices?',
      body: 'From now on, when finance confirms the money that completes an instalment, the system issues its invoice and posts it, dated the day the instalment was paid in full. It leaves alone a contract whose order has Hold invoices ticked. Nothing is issued now: the ones listed here wait for the Issue button, or until more money is confirmed or the terms change on the same order.',
      confirmLabel: 'Switch it on',
    }))) return;
    flip.mutate(on);
  };
  const issueNow = async (): Promise<void> => {
    if (!(await askConfirm({
      title: `Issue ${invoices(ready.length)} now?`,
      body: `${fmtSen(readySen)} in all. Each is dated the day its instalment was paid in full, as listed, and is posted to the ledger.`,
      confirmLabel: 'Issue them',
    }))) return;
    setRun(null);
    issue.mutate(undefined, { onSuccess: setRun });
  };

  return (
    <div style={{ ...cardStyle, borderColor: list.isError ? bad : clean ? good : bad }} className="space-y-2" data-testid="paid-stages-card">
      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
        <b>Renovation instalments paid in full with no invoice</b>
        {list.isLoading && <span style={small}>Checking…</span>}
        {list.isError && <span style={{ ...small, color: bad }}>not checked: {userErrorText(list.error, 'the read failed')}</span>}
        {list.data && (
          <span style={{
            padding: '2px 10px', borderRadius: 999, fontWeight: 700, fontSize: 'var(--fs-12)',
            background: clean ? 'rgba(47, 93, 79, 0.12)' : 'rgba(184, 51, 31, 0.12)', color: clean ? good : bad,
          }}>
            {clean ? 'none' : `${toBill.length} to bill`}
          </span>
        )}
        {ready.length > 0 && can('scm.renovation.bill') && (
          <button type="button" disabled={issue.isPending} onClick={() => { void issueNow(); }}
            style={{ marginLeft: 'auto', border: `1px solid ${good}`, color: good, background: 'none', borderRadius: 6, padding: '4px 12px', cursor: 'pointer', fontSize: 'var(--fs-12)', fontWeight: 700 }}>
            {issue.isPending ? 'Issuing…' : `Issue ${invoices(ready.length)} now`}
          </button>
        )}
      </div>
      {list.data && (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...small }}>
          <input type="checkbox" checked={list.data.on} disabled={flip.isPending} onChange={(e) => { void switchTo(e.target.checked); }} />
          The system issues them by itself when finance confirms the money
        </label>
      )}
      {flip.isError && <div style={{ ...small, color: bad }}>Not saved. {userErrorText(flip.error, 'Refresh to check, then try again.')}</div>}
      {issue.isError && <div style={{ ...small, color: bad }}>It stopped: {userErrorText(issue.error, 'Refresh to see what is left, then try again.')}</div>}
      {run && (
        <div style={{ ...small, fontWeight: 600, color: run.left.length === 0 && run.issued.every((i) => !i.notPosted) ? good : bad }}>
          {[run.issued.length > 0 ? issuedText(run.issued) : 'No invoice was issued.', ...run.left.map((l) => `${l.soDocNo}: ${l.reason}`)].join(' ')}
        </div>
      )}
      {toBill.length > 0 && <StageTable stages={toBill} label="Instalments to bill" />}
      {held.length > 0 && (
        <details style={small}>
          <summary>{held.length} held: Hold invoices is ticked on the order</summary>
          <StageTable stages={held} label="Held instalments" />
        </details>
      )}
    </div>
  );
};
