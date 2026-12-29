/* "Hold invoices" beside a renovation contract's payment schedule (owner, 29 Dec 2026). The system invoices an
   instalment when finance confirms it is paid in full; ticked, it leaves this contract alone, and Bill still works.
   Taking the tick off invoices what is paid already, so it asks first (backend routes/renovation bill-hold). For
   whoever may bill the contract: the page decides whether to show it. */
import type { ReactElement } from 'react';
import { fmtDate } from '../../vendor/shared/format';
import { refusalOf, renoSend, useRenoMutation } from '../../lib/renovation/api';
import { issuedText, readyStagesText, type AutoBillState, type IssuedInvoice } from '../../lib/renovation/autoBill';
import { serviceConfirm, serviceNotify } from '../../vendor/scm/lib/dialog-service';
import { useSoInstalments } from './renovationSoInstalments';

function hint(s: AutoBillState): string {
  if (!s.held) {
    return s.on
      ? 'The system invoices each instalment once finance confirms it is paid in full. Tick to stop that on this contract.'
      : 'The system does not issue invoices by itself at the moment. Ticked, it leaves this contract alone when it does.';
  }
  const by = [s.heldBy ? `by ${s.heldBy}` : '', s.heldAt ? `on ${fmtDate(s.heldAt)}` : ''].filter(Boolean).join(' ');
  const waiting = s.ready.length > 0 ? ` Paid in full and waiting: ${readyStagesText(s.ready)}.` : '';
  return `Held${by ? ` ${by}` : ''}. The system issues no invoice on this contract; Bill still works.${waiting}`;
}

export function BillHoldTick({ docNo }: { docNo: string }): ReactElement | null {
  const state = useSoInstalments(docNo, true).data?.autoBill;
  const save = useRenoMutation((hold: boolean) =>
    renoSend<{ hold: boolean; invoices: IssuedInvoice[] }>(`/sales-orders/${encodeURIComponent(docNo)}/bill-hold`, 'PUT', { hold }));
  if (!state) return null;
  const issues = state.on ? state.ready : [];

  const change = async (hold: boolean): Promise<void> => {
    const one = issues.length === 1;
    if (!hold && issues.length > 0 && !(await serviceConfirm({
      title: one ? 'Issue its invoice now?' : `Issue ${issues.length} invoices now?`,
      body: `Paid in full, so the system invoices ${one ? 'it' : 'them'} as soon as the hold is off: ${readyStagesText(issues)}.`,
      confirmLabel: 'Take the hold off',
    }))) return;
    try {
      const saved = await save.mutateAsync(hold);
      if (saved.invoices.length > 0) void serviceNotify({ title: 'Hold taken off', body: issuedText(saved.invoices) });
      else if (!hold && issues.length > 0) void serviceNotify({ title: 'Hold taken off', body: 'No invoice could be issued just now. Self-check lists what is waiting and why.', tone: 'error' });
    } catch (e) {
      void serviceNotify({ title: 'Not saved', body: refusalOf(e).message, tone: 'error' });
    }
  };

  return (
    <div className="mb-3 text-[12.5px]">
      <label className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink md:min-h-0">
        <input type="checkbox" checked={state.held} disabled={save.isPending} onChange={(e) => { void change(e.target.checked); }} />
        Hold invoices
      </label>
      <p className="text-ink-secondary">{hint(state)}</p>
    </div>
  );
}
