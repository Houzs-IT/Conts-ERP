import type { ReactElement } from 'react';
import { Package } from 'lucide-react';
import { ModalOverlay } from '../../components/scm-v2/DocumentRelationshipMapModal';
import type { PackageSupplierGroup } from './poPackageLines';

const ITEM_CODES_SHOWN = 6;

export function PoPackageSupplierDialog({ packageCode, groups, supplierNameOf, onPick, onClose }: {
  packageCode: string | null;
  groups: PackageSupplierGroup[];
  supplierNameOf: (supplierId: string) => string;
  onPick: (supplierId: string) => void;
  onClose: () => void;
}): ReactElement {
  return (
    <ModalOverlay open={packageCode !== null} onClose={onClose} title={`${packageCode ?? 'Package'}: which supplier is this PO for?`} icon={<Package size={16} />}>
      <p className="mb-2 text-[12.5px] text-ink-secondary">Each product is listed under its main supplier. Pick one: it becomes the creditor and its products are added at its price. Order the rest on a PO to their own supplier.</p>
      <div className="space-y-2">
        {groups.map((group) => {
          const itemText = group.items.slice(0, ITEM_CODES_SHOWN).map((packageItem) => (packageItem.qty > 1 ? `${packageItem.itemCode} x${packageItem.qty}` : packageItem.itemCode)).join(', ')
            + (group.items.length > ITEM_CODES_SHOWN ? ` and ${group.items.length - ITEM_CODES_SHOWN} more` : '');
          const countText = `${group.items.length} product${group.items.length === 1 ? '' : 's'}`;
          if (group.supplierId === null) {
            return (
              <div key="no-main-supplier" className="rounded-lg border border-dashed border-border px-3 py-2.5">
                <span className="block text-[13px] font-semibold text-ink-secondary">No main supplier · {countText}</span>
                <span className="block text-[12px] text-ink-muted">{itemText}. Set a main supplier on these products first.</span>
              </div>
            );
          }
          const supplierId = group.supplierId;
          return (
            <button key={supplierId} type="button" onClick={() => onPick(supplierId)}
              className="flex min-h-11 w-full flex-col items-start rounded-lg border border-border bg-surface px-3 py-2.5 text-left hover:border-primary hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
              <span className="block text-[13px] font-semibold text-ink">{supplierNameOf(supplierId)} · {countText}</span>
              <span className="block text-[12px] text-ink-muted">{itemText}</span>
            </button>
          );
        })}
      </div>
    </ModalOverlay>
  );
}
