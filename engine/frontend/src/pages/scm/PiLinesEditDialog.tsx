/* Edit lines on a purchase invoice (chew, 2 Dec 2026: 我要什么阶段都可以改): each line's account and description, at
   any stage — a paid invoice too. Never its money: qty and price stay with the Edit page, which a paid invoice locks.
   An empty account books the line to its item group's purchase account, as before. Each changed line is saved on its
   own (PATCH /purchase-invoices/:id/items/:itemId); an invoice already in the books re-posts its entry. */
import { useMemo, useState } from 'react';
import { Button } from '../../components/Button';
import { Modal } from '../../vendor/scm/components/Modal';
import { AccountSelect } from '../../vendor/scm/components/AccountSelect';
import { useAccounts, postableAccounts } from '../../vendor/scm/lib/accounting-queries';
import { useUpdatePurchaseInvoiceItem } from '../../vendor/scm/lib/purchase-invoice-queries';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { fmtMoneySen } from '@2990s/shared';
import { userErrorText } from '../../lib/error-sentences';

export type PiLineToEdit = { id: string; item_code?: string | null; description?: string | null; account_code?: string | null; line_total_sen?: number | null };
type Row = { id: string; code: string; description: string; accountCode: string; amountSen: number; was: { description: string; accountCode: string } };

export function PiLinesEditDialog({ piId, currency, items, onClose }: { piId: string; currency: string; items: PiLineToEdit[]; onClose: () => void }) {
  const accountsQ = useAccounts();
  const accounts = useMemo(() => postableAccounts(accountsQ.data?.accounts ?? []), [accountsQ.data]);
  const update = useUpdatePurchaseInvoiceItem();
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[]>(() => items.map((it) => {
    const description = it.description ?? '';
    const accountCode = it.account_code ?? '';
    return { id: it.id, code: it.item_code ?? '', description, accountCode, amountSen: Number(it.line_total_sen ?? 0), was: { description, accountCode } };
  }));
  const set = (id: string, patch: Partial<Row>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const save = async () => {
    const changed = rows.filter((r) => r.description !== r.was.description || r.accountCode !== r.was.accountCode);
    if (changed.some((r) => !r.accountCode && !r.code)) {
      void notify({ title: 'Pick an account', body: 'A line with no item books to the account chosen for it.', tone: 'error' });
      return;
    }
    setBusy(true);
    try {
      for (const r of changed) {
        await update.mutateAsync({
          id: piId, itemId: r.id,
          ...(r.description !== r.was.description ? { description: r.description } : {}),
          ...(r.accountCode !== r.was.accountCode ? { accountCode: r.accountCode } : {}),
        });
      }
      onClose();
    } catch (err) {
      void notify({ title: 'Save failed', body: userErrorText(err, 'Refresh to check, then try again.'), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Edit lines" ariaLabel="Edit lines" width="min(980px, 100%)" onClose={onClose}
      actions={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>Save lines</Button>
        </>
      )}>
      <p className="text-[13px] text-ink-muted" style={{ margin: '0 0 12px' }}>
        Each line&rsquo;s account and description. The amounts stay as they are. An empty account books the line to its item group&rsquo;s purchase account.
      </p>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-ink-muted">
            <th className="py-2 pr-3">Item</th>
            <th className="py-2 pr-3">Account</th>
            <th className="py-2 pr-3">Description</th>
            <th className="py-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} className="border-t border-line">
              <td className="py-2 pr-3 whitespace-nowrap">{r.code || '—'}</td>
              <td className="py-2 pr-3" style={{ minWidth: 240 }}>
                <AccountSelect accounts={accounts} value={r.accountCode} onChange={(code) => set(r.id, { accountCode: code })}
                  placeholder={r.code ? '— the item group’s account —' : '— purchase account —'} />
              </td>
              <td className="py-2 pr-3">
                <input aria-label={`Line ${i + 1} description`} className="w-full rounded border border-line px-2 py-1" value={r.description}
                  onChange={(e) => set(r.id, { description: e.target.value })} />
              </td>
              <td className="py-2 text-right tabular-nums whitespace-nowrap">{currency} {fmtMoneySen(r.amountSen)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
