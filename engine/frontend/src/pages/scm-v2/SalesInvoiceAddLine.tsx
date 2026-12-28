import { useMemo, useState, type ReactNode } from 'react';
import { Plus, Save, X } from 'lucide-react';
import { Button } from '../../components/Button';
import { MoneyInput } from '../../vendor/scm/components/MoneyInput';
import { NumberInput } from '../../vendor/scm/components/NumberInput';
import { ADD_LINE_LABEL } from '../../vendor/scm/lib/add-line-handoff';
import { useAddSalesInvoiceItem } from '../../vendor/scm/lib/sales-invoice-queries';
import { useMfgProducts } from '../../vendor/scm/lib/mfg-products-queries';
import { mfgCategoryLabel } from '../../vendor/shared/product-categories';

export type SalesInvoiceAddLine = {
  action: ReactNode;
  panel: ReactNode;
};

type Draft = {
  itemCode: string;
  description: string;
  qty: number;
  unitPriceSen: number;
  discountSen: number;
};

const EMPTY: Draft = { itemCode: '', description: '', qty: 1, unitPriceSen: 0, discountSen: 0 };

const DATALIST_ID = 'si-add-line-products';

const lineTotalSen = (d: Draft): number =>
  Math.max(0, d.qty * d.unitPriceSen - d.discountSen);

const LABEL = 'text-[12px] text-ink-muted';
const INPUT =
  'rounded-md border border-border bg-canvas px-2 py-1.5 text-[13px] text-ink focus:border-primary focus:outline-none';

export function useSalesInvoiceAddLine(
  invoiceId: string | null,
  canAdd: boolean,
): SalesInvoiceAddLine {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const addItem = useAddSalesInvoiceItem();

  const products = useMfgProducts({ enabled: open });

  const close = () => {
    setOpen(false);
    setDraft(EMPTY);
    setError(null);
  };

  const submit = async () => {
    const itemCode = draft.itemCode.trim();
    if (!itemCode) {
      setError('Item code is required — pick a SKU before adding the line.');
      return;
    }
    if (!(draft.qty > 0)) {
      setError('Quantity must be more than zero.');
      return;
    }
    if (!invoiceId) {
      setError('This invoice is still loading — try again in a moment.');
      return;
    }
    setError(null);
    try {
      await addItem.mutateAsync({
        id: invoiceId,
        itemCode,
        description: draft.description.trim() || null,
        qty: draft.qty,
        unitPriceSen: draft.unitPriceSen,
        discountSen: draft.discountSen,
        uom: 'UNIT',
      });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The line was not added. Please try again.');
    }
  };

  const action = useMemo<ReactNode>(() => {
    if (!canAdd || open) return null;
    return (
      <Button variant="secondary" icon={<Plus size={14} />} onClick={() => setOpen(true)}>
        {ADD_LINE_LABEL}
      </Button>
    );
  }, [canAdd, open]);

  if (!canAdd || !open) return { action, panel: null };

  const panel = (
    <fieldset className="mt-3 rounded-lg border border-primary/40 bg-surface p-4">
      <legend className="px-1 font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">
        New line
      </legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Item code</span>
          <input
            type="text"
            list={DATALIST_ID}
            className={`${INPUT} font-mono`}
            placeholder="Type to search SKUs by code or name…"
            value={draft.itemCode}
            onChange={(e) => setDraft((d) => ({ ...d, itemCode: e.target.value }))}
          />
          <datalist id={DATALIST_ID}>
            {(products.data ?? []).map((p) => (
              <option key={p.id} value={p.code}>
                {p.name} · {mfgCategoryLabel(p.category)}
              </option>
            ))}
          </datalist>
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Description</span>
          <input
            type="text"
            className={INPUT}
            placeholder="What the customer is being billed for"
            value={draft.description}
            onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          />
        </label>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Qty</span>
          <NumberInput
            sign="unsigned"
            decimal={false}
            className={`${INPUT} text-right`}
            value={draft.qty}
            onValueChange={(n) => setDraft((d) => ({ ...d, qty: n ?? 0 }))}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Unit price</span>
          <MoneyInput
            bare
            selectOnFocus
            inputClassName={`${INPUT} text-right`}
            valueSen={draft.unitPriceSen}
            onCommit={(sen) => setDraft((d) => ({ ...d, unitPriceSen: sen ?? 0 }))}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Discount</span>
          <MoneyInput
            bare
            selectOnFocus
            inputClassName={`${INPUT} text-right`}
            valueSen={draft.discountSen}
            onCommit={(sen) => setDraft((d) => ({ ...d, discountSen: sen ?? 0 }))}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL}>Amount</span>
          <output className={`${INPUT} bg-surface-dim text-right tabular-nums text-ink-muted`}>
            {(lineTotalSen(draft) / 100).toLocaleString('en-MY', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </output>
        </label>
      </div>

      {error && (
        <div role="alert" className="mt-3 rounded-md border border-err/40 bg-err/5 px-3 py-2 text-[12px] text-err">
          {error}
        </div>
      )}

      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="ghost" icon={<X size={14} />} onClick={close} disabled={addItem.isPending}>
          Cancel
        </Button>
        <Button variant="primary" icon={<Save size={14} />} onClick={() => void submit()} disabled={addItem.isPending}>
          {addItem.isPending ? 'Adding…' : 'Add to invoice'}
        </Button>
      </div>
    </fieldset>
  );

  return { action, panel };
}
