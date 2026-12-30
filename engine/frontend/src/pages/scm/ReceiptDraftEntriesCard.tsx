// Draft entries for the official receipts waiting for the bank — the Self-check card that makes them for receipts
// recorded before drafting began (finance, 21 Dec 2026). New money in is drafted when it is recorded; this is for the
// ones already waiting. A draft posts nothing: it shows the entry that will post, and it posts when the receipt is
// confirmed — by hand, or from the bank statement.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { retryUnlessClientError } from '../../lib/retryPolicy';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { userErrorText } from '../../lib/error-sentences';

type Plan = { missing: number };
type NotDrafted = {
  paymentId: string; source: 'SOPAY' | 'SIPAY'; orNumber: string | null; docNo: string | null; customerName: string | null;
  amountSen: number; paidAt: string | null; kind: 'no_account' | 'nothing_to_draft' | 'other'; reason: string;
};
type Batch = { drafted: number; notDrafted: NotDrafted[]; remaining: number };
const rm = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const PLAN_KEY = ['receipt-draft-entries-plan'] as const;

const cardStyle = {
  background: 'var(--c-paper)', border: '1px solid var(--c-line)',
  borderRadius: 10, padding: 'var(--space-4, 16px)',
} as const;
const good = 'var(--c-secondary-a)';
const bad = 'var(--c-festive-b)';

/** Batches until nothing is left; the ones the server would not draft are stepped over (`skip`), never retried. */
const useRunDrafts = (onBatch: (sum: Batch) => void) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const sum: Batch = { drafted: 0, notDrafted: [], remaining: -1 };
      for (;;) {
        const r = await authedFetch<Batch>('/accounting/receipts/draft-entries', {
          method: 'POST', body: JSON.stringify({ skip: sum.notDrafted.length }),
        });
        sum.drafted += r.drafted; sum.notDrafted = [...sum.notDrafted, ...r.notDrafted]; sum.remaining = r.remaining;
        onBatch({ ...sum });
        if (r.remaining <= 0 || r.drafted + r.notDrafted.length === 0) return sum;
      }
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: PLAN_KEY }); },
  });
};

export const ReceiptDraftEntriesCard = () => {
  const plan = useQuery({
    queryKey: PLAN_KEY,
    queryFn: () => authedFetch<Plan>('/accounting/receipts/draft-entries'),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
  const [progress, setProgress] = useState<Batch | null>(null);
  const run = useRunDrafts(setProgress);
  const askConfirm = useConfirm();
  const n = plan.data?.missing;
  const clean = n === 0;

  return (
    <div style={{ ...cardStyle, borderColor: plan.isError ? bad : clean ? good : bad }} className="space-y-2" data-testid="receipt-draft-entries-card">
      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
        <b>Draft entries for receipts waiting for the bank</b>
        {plan.isLoading && <span style={{ fontSize: 'var(--fs-13)' }}>Counting…</span>}
        {plan.isError && <span style={{ fontSize: 'var(--fs-13)', color: bad }}>not checked — the read failed</span>}
        {n != null && (
          <span style={{
            padding: '2px 10px', borderRadius: 999, fontWeight: 700, fontSize: 'var(--fs-12)',
            background: clean ? 'rgba(47, 93, 79, 0.12)' : 'rgba(184, 51, 31, 0.12)', color: clean ? good : bad,
          }}>
            {clean ? 'every waiting receipt has one' : `${n} receipt${n === 1 ? '' : 's'} without one`}
          </span>
        )}
        {n != null && n > 0 && !run.data && (
          <button type="button" disabled={run.isPending}
            onClick={() => {
              void askConfirm({
                title: `Draft ${n} entr${n === 1 ? 'y' : 'ies'} now?`,
                body: 'Each receipt waiting for the bank gets its journal entry as a draft: Dr the bank / Cr the customer. A draft is not in the ledger or any report. It posts when the receipt is confirmed — by hand, or from the bank statement.',
                confirmLabel: 'Draft them',
              }).then((ok) => { if (ok) run.mutate(); });
            }}
            style={{ marginLeft: 'auto', border: `1px solid ${good}`, color: good, background: 'none', borderRadius: 6, padding: '4px 12px', cursor: 'pointer', fontSize: 'var(--fs-12)', fontWeight: 700 }}>
            {run.isPending ? (progress ? `Drafting… ${progress.drafted} done, ${progress.remaining} left` : 'Drafting…') : `Draft ${n} entr${n === 1 ? 'y' : 'ies'} now`}
          </button>
        )}
      </div>
      <div style={{ fontSize: 'var(--fs-12)', color: 'var(--c-ink-soft)' }}>
        Money recorded from today is drafted on its own. Card money is left out: it is confirmed on merchant reconciliation.
      </div>
      {run.isError && (
        <div style={{ fontSize: 'var(--fs-13)', color: bad }}>
          The run stopped: {userErrorText(run.error, 'Refresh to check, then try again.')}
          {progress && ` — ${progress.drafted} drafted so far and kept; press again for the rest.`}
        </div>
      )}
      {run.data && (
        <div style={{ fontSize: 'var(--fs-13)', color: run.data.notDrafted.length > 0 ? bad : good, fontWeight: 600 }}>
          Drafted {run.data.drafted}{run.data.notDrafted.length > 0 ? `, not drafted ${run.data.notDrafted.length}:` : '.'}
          {run.data.notDrafted.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-13)', fontWeight: 400, marginTop: 6, color: 'var(--c-ink)' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--c-line)' }}>
                  <th>Receipt</th><th>{run.data.notDrafted.some((f) => f.source === 'SIPAY') ? 'Order / invoice' : 'Sales order'}</th><th>Customer</th><th style={{ textAlign: 'right' }}>Amount</th><th>Why</th>
                </tr>
              </thead>
              <tbody>
                {run.data.notDrafted.map((f) => (
                  <tr key={f.paymentId} style={{ borderBottom: '1px solid var(--c-line)', verticalAlign: 'top' }}>
                    <td>{f.orNumber ?? '—'}</td>
                    <td>
                      {f.docNo && f.source === 'SOPAY'
                        ? <Link to={`/scm/sales-orders/${encodeURIComponent(f.docNo)}`}>{f.docNo}</Link>
                        : (f.docNo ?? '—')}
                    </td>
                    <td>{f.customerName ?? '—'}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{rm(f.amountSen)}</td>
                    <td style={{ color: f.kind === 'nothing_to_draft' ? good : bad }}>{f.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};
