import { useConfirm } from '../ConfirmDialog';
import { bookedBefore } from '../../lib/claims';
import { date } from '../../lib/format';
import type { PortalStrings } from '../../lib/portalI18n';

/**
 * Handed in before? Asked by the phone's Receipts page and a job's Claim box before a receipt or a supplier's bill goes,
 * as My claims asks (chew, 21 Dec 2026: one photo had come in from the job, then from the Receipts page). It names the
 * paper already in and its date, never what it cost: a cleaner or a technician sees no amount but their own.
 */
export function useBookedBefore(t: PortalStrings) {
  const [dialog, ask] = useConfirm();
  const words = t.claimPay.booked;
  /** True to hand it in: nothing like it is in, or the person says it is another one. */
  async function isNew(bill: Parameters<typeof bookedBefore>[0]): Promise<boolean> {
    const matches = await bookedBefore(bill);
    if (matches.length === 0) return true;
    return (await ask({
      title: words.title, confirmLabel: words.send, cancelLabel: t.common.back, danger: true,
      body: (
        <div className="flex flex-col gap-2">
          <span>{words.body}</span>
          <ul className="m-0 pl-0 list-none flex flex-col gap-1.5" data-testid="booked-before">
            {matches.map(m => (
              <li key={`${m.source}-${m.docNo}`} className="rounded-control bg-muted px-3 py-2 text-meta">
                <span className="font-semibold">{m.docNo}</span>{m.date ? ` · ${date(m.date)}` : ''}
                {m.same.includes('photo or file') ? <span className="block text-muted-ink">{words.photo}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ),
    })) !== null;
  }
  return [dialog, isNew] as const;
}
