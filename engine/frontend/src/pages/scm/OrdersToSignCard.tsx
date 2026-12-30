// Renovation jobs keyed as ordinary sales orders that are not contracts yet — the Self-check card (finance, 22 Dec 2026).
// New Sales Order signs a live renovation order as its contract, and saving the payment terms later signs one whose terms
// were not known; this lists the rest with why each waits, and signs the ones nothing stops (backend
// routes/renovation-new-order signOrderNow). Signing cannot be undone, so it asks first.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { retryUnlessClientError } from '../../lib/retryPolicy';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { userErrorText } from '../../lib/error-sentences';

type Order = { docNo: string; soDate: string; customerName: string; projectName: string; priceSen: number; waits: string | null };
type Result = { docNo: string; signed: boolean; reason: string | null };
const rm = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const KEY = ['renovation-orders-to-sign'] as const;

const cardStyle = {
  background: 'var(--c-paper)', border: '1px solid var(--c-line)',
  borderRadius: 10, padding: 'var(--space-4, 16px)',
} as const;
const good = 'var(--c-secondary-a)';
const bad = 'var(--c-festive-b)';

export const OrdersToSignCard = () => {
  const list = useQuery({
    queryKey: KEY,
    queryFn: () => authedFetch<{ orders: Order[]; signsContracts: boolean }>('/renovation/orders-to-sign'),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
  const qc = useQueryClient();
  const [results, setResults] = useState<Result[] | null>(null);
  const run = useMutation({
    mutationFn: () => authedFetch<{ results: Result[] }>('/renovation/orders-to-sign/run', { method: 'POST', body: '{}' }),
    onSuccess: (r) => setResults(r.results),
    onSettled: () => { void qc.invalidateQueries({ queryKey: KEY }); void qc.invalidateQueries({ queryKey: ['receipt-draft-entries-plan'] }); },
  });
  const askConfirm = useConfirm();
  if (list.data && !list.data.signsContracts) return null;
  const orders = list.data?.orders ?? [];
  const ready = orders.filter((o) => o.waits === null);
  const clean = list.data !== undefined && orders.length === 0;

  return (
    <div style={{ ...cardStyle, borderColor: list.isError ? bad : clean ? good : bad }} className="space-y-2" data-testid="orders-to-sign-card">
      <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
        <b>Renovation jobs keyed as sales orders</b>
        {list.isLoading && <span style={{ fontSize: 'var(--fs-13)' }}>Checking…</span>}
        {list.isError && <span style={{ fontSize: 'var(--fs-13)', color: bad }}>not checked — the read failed</span>}
        {list.data && (
          <span style={{
            padding: '2px 10px', borderRadius: 999, fontWeight: 700, fontSize: 'var(--fs-12)',
            background: clean ? 'rgba(47, 93, 79, 0.12)' : 'rgba(184, 51, 31, 0.12)', color: clean ? good : bad,
          }}>
            {clean ? 'every one is a contract' : `${orders.length} not a contract yet`}
          </span>
        )}
        {ready.length > 0 && (
          <button type="button" disabled={run.isPending}
            onClick={() => {
              void askConfirm({
                title: `Turn ${ready.length} order${ready.length === 1 ? '' : 's'} into contracts?`,
                body: `${ready.map((o) => `${o.docNo} (${o.customerName})`).join(', ')}. Each gets its own customer account and advance account, its payments move onto that customer, and its money in is drafted for the bank. It cannot be turned back into an ordinary order.`,
                confirmLabel: 'Turn them',
              }).then((ok) => { if (ok) run.mutate(); });
            }}
            style={{ marginLeft: 'auto', border: `1px solid ${good}`, color: good, background: 'none', borderRadius: 6, padding: '4px 12px', cursor: 'pointer', fontSize: 'var(--fs-12)', fontWeight: 700 }}>
            {run.isPending ? 'Turning…' : `Turn the ${ready.length} ready one${ready.length === 1 ? '' : 's'} now`}
          </button>
        )}
      </div>
      <div style={{ fontSize: 'var(--fs-12)', color: 'var(--c-ink-soft)' }}>
        A confirmed sales order on a renovation project becomes its contract when it is saved with its payment schedule. These are the ones that are not yet, and why.
      </div>
      {run.isError && <div style={{ fontSize: 'var(--fs-13)', color: bad }}>Nothing more was turned: {userErrorText(run.error, 'Refresh to check, then try again.')}</div>}
      {results && results.length > 0 && (
        <div style={{ fontSize: 'var(--fs-13)', fontWeight: 600, color: results.every((r) => r.signed) ? good : bad }}>
          {results.map((r) => (r.signed ? `${r.docNo} is now a contract.` : `${r.docNo} was not turned: ${r.reason ?? 'unknown reason'}`)).join(' ')}
        </div>
      )}
      {orders.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-13)', marginTop: 6 }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--c-line)' }}>
              <th>Sales order</th><th>Customer</th><th>Project</th><th style={{ textAlign: 'right' }}>Price</th><th>Why it is not a contract yet</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.docNo} style={{ borderBottom: '1px solid var(--c-line)', verticalAlign: 'top' }}>
                <td><Link to={`/scm/sales-orders/${encodeURIComponent(o.docNo)}`}>{o.docNo}</Link></td>
                <td>{o.customerName}</td>
                <td>{o.projectName || '—'}</td>
                <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{rm(o.priceSen)}</td>
                <td style={{ color: o.waits === null ? good : bad }}>{o.waits ?? 'Ready: nothing stops it.'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
