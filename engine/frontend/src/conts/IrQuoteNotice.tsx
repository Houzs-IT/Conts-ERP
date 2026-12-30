/* Conts only: what New Sales Order says when it was filled from an IR CRM quotation (conts/irQuote.ts). */
import { Link } from 'react-router-dom';
import type { IrQuoteAnswer } from './irQuote';

/** Under an item of the quotation that has no product here yet, in red, until one is picked (user, 24 Dec 2026:
 *  "转去SO就有红色remarks"). `quoted` is what the quotation said: its name, quantity and price. */
export function NoSkuNote({ quoted }: { quoted: string }) {
  return <p className="m-0 px-1 text-[13px] font-semibold text-err">No SKU in the ERP: {quoted}. Pick a product for it.</p>;
}

const tone = { info: 'border-border bg-primary-soft text-ink', warn: 'border-warning-text/30 bg-warning-bg text-warning-text' };

export function IrQuoteNotice({ answer, failed, left, onRetry }: { answer: IrQuoteAnswer | undefined; failed: string | null; left: number; onRetry: () => void }) {
  if (failed) {
    return (
      <div role="alert" className={`rounded-lg border px-4 py-3 text-[13px] ${tone.warn}`}>
        <div className="font-semibold">The quotation could not be loaded</div>
        <div className="mt-0.5">{failed} <button type="button" className="font-semibold underline" onClick={onRetry}>Try again</button></div>
      </div>
    );
  }
  if (!answer) return <div role="status" className={`rounded-lg border px-4 py-3 text-[13px] ${tone.info}`}>Loading the quotation...</div>;
  const { quote, soDocNo } = answer;
  return (
    <div className="space-y-2">
      {soDocNo && (
        <div role="alert" className={`rounded-lg border px-4 py-3 text-[13px] ${tone.warn}`}>
          This quotation is already sales order <Link className="font-semibold underline" to={`/scm/sales-orders/${encodeURIComponent(soDocNo)}`}>{soDocNo}</Link>. Pressing Create makes a second one.
        </div>
      )}
      <div role="status" className={`rounded-lg border px-4 py-3 text-[13px] ${left > 0 ? tone.warn : tone.info}`}>
        <div className="font-semibold">Filled from {quote.salesperson ? `${quote.salesperson}'s` : 'an'} IR CRM quotation for {quote.customer.name}</div>
        <div className="mt-0.5">
          {left > 0
            ? `${left} item${left === 1 ? ' has' : 's have'} no product here yet. Pick one for each, or remove it. The quoted price is kept.`
            : 'Check the customer, items and payment, then press Create. Nothing is saved until then.'}
        </div>
      </div>
    </div>
  );
}
