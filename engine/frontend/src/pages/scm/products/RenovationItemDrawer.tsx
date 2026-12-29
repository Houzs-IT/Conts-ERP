import { useEffect, useRef, useState, type RefObject } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../../../components/Button';
import { userErrorText } from '../../../lib/error-sentences';
import { useEscapeLayer } from '../../../lib/escapeStack';
import { useConfirm } from '../../../vendor/scm/components/ConfirmDialog';
import { useNotify } from '../../../vendor/scm/components/NotifyDialog';
import {
  useCreateMfgProduct,
  useUpdateMfgProductCatalog,
  type MfgProductCatalogPatch,
  type MfgProductRow,
} from '../../../vendor/scm/lib/mfg-products-queries';
import { categoryGroupOf, isCatalogGroup, type CatalogGroup } from '../../../vendor/shared/renovation-catalog';
import { useRenovationCatalog } from '../../../vendor/scm/lib/renovation-catalog-queries';
import { fmtSen } from '../../../vendor/shared/format';
import { costMarker } from '../costMarker';
import { deactivateSkuConfirm } from './deactivateSkuConfirm';
import { SkuPhotoSection } from './SkuPhotoSection';
import { UomSelect } from './UomSelect';
import { SizeButton, SkuItemStatusBadge, SkuStatusBadge, SkuThumb, itemCodeOf, itemNameOf, sizeOf, type SkuItem } from './renovationSkuColumns';
import { TinSizeInput } from '../../../vendor/scm/components/TinSizeInput';
import { TIN_SIZE_HINT, tinSizeLabelOf } from '../../../vendor/scm/lib/sku-items';
import styles from '../Products.module.css';

type CatalogSave = ReturnType<typeof useUpdateMfgProductCatalog>;

export async function saveEverySize(
  save: CatalogSave,
  changes: ReadonlyArray<{ sku: MfgProductRow; patch: MfgProductCatalogPatch }>,
): Promise<string | null> {
  for (const [position, { sku, patch }] of changes.entries()) {
    try {
      await save.mutateAsync({ id: sku.id, ...patch });
    } catch (cause) {
      const saved = changes.slice(0, position).map((change) => sizeOf(change.sku));
      const unsaved = changes.slice(position).map((change) => sizeOf(change.sku));
      const reason = userErrorText(cause, 'Could not save.');
      return `Saved: ${saved.join(', ') || 'none'}. Not saved: ${unsaved.join(', ')}. ${reason}`;
    }
  }
  return null;
}

export const statusChanges = (skus: readonly MfgProductRow[], status: 'ACTIVE' | 'INACTIVE') =>
  skus.filter((sku) => sku.status !== status).map((sku) => ({ sku, patch: { status } }));

type SharedDraft = {
  name?: string;
  sub?: string | null;
  uom?: string;
  side?: 'conts' | 'dream_crafter' | null;
};

function sharedPatch(sku: MfgProductRow, draft: SharedDraft): MfgProductCatalogPatch {
  const patch: MfgProductCatalogPatch = {};
  const name = draft.name === undefined ? undefined : `${draft.name.trim()} ${sizeOf(sku)}`;
  if (name !== undefined && name !== sku.name) patch.name = name;
  if (draft.sub !== undefined && draft.sub !== (sku.sub_category ?? null)) patch.subCategory = draft.sub;
  if (draft.uom !== undefined && draft.uom !== (sku.uom ?? 'UNIT')) patch.uom = draft.uom;
  if (draft.side !== undefined && draft.side !== (sku.companySide ?? null)) patch.companySide = draft.side;
  return patch;
}

export function useDrawerLayer(onEscape: () => void): RefObject<HTMLElement | null> {
  const drawerRef = useRef<HTMLElement>(null);
  useEscapeLayer(() => {
    const backdrops = document.querySelectorAll(`.${styles.drawerBackdrop}`);
    if (backdrops[backdrops.length - 1] === drawerRef.current?.parentElement) onEscape();
  });
  useEffect(() => {
    const opener = document.activeElement;
    drawerRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return drawerRef;
}

export function RenovationItemDrawer({ item, showCost, onClose, onOpenSize }: {
  item: SkuItem;
  showCost: boolean;
  onClose: () => void;
  onOpenSize: (sku: MfgProductRow) => void;
}) {
  const notify = useNotify();
  const confirm = useConfirm();
  const catalog = useRenovationCatalog();
  const save = useUpdateMfgProductCatalog();
  const create = useCreateMfgProduct();
  const [draft, setDraft] = useState<SharedDraft>({});
  const [newSize, setNewSize] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const first = item.skus[0];
  const code = itemCodeOf(item);
  const name = itemNameOf(item);
  const derived = first.category_group ?? categoryGroupOf(first.category) ?? 'RAW';
  const group: CatalogGroup = isCatalogGroup(derived) ? derived : 'RAW';
  const sub = draft.sub !== undefined ? draft.sub : first.sub_category ?? null;
  const uom = draft.uom ?? first.uom ?? 'UNIT';
  const side = draft.side !== undefined ? draft.side : first.companySide ?? null;
  const changes = item.skus
    .map((sku) => ({ sku, patch: sharedPatch(sku, draft) }))
    .filter((change) => Object.keys(change.patch).length > 0);
  const hasActiveSize = item.skus.some((sku) => sku.status === 'ACTIVE');
  const hasUnsavedEntry = changes.length > 0 || Boolean(newSize?.trim());

  const requestClose = async (): Promise<void> => {
    if (hasUnsavedEntry && !(await confirm({ title: 'Discard your changes?', confirmLabel: 'Discard', danger: true }))) {
      drawerRef.current?.focus();
      return;
    }
    onClose();
  };
  const drawerRef = useDrawerLayer(() => void requestClose());

  const apply = async (planned: Parameters<typeof saveEverySize>[1], done: string): Promise<void> => {
    setError(null);
    setIsSaving(true);
    const failure = await saveEverySize(save, planned);
    setIsSaving(false);
    if (failure) {
      setError(failure);
      return;
    }
    setDraft({});
    void notify({ title: done });
  };
  const saveShared = (): void => {
    if (draft.name !== undefined && !draft.name.trim()) return setError('Name is required.');
    if (draft.sub === null && catalog.pickable(group).length > 0) return setError('Choose the sub-category.');
    void apply(changes, `${code} saved.`);
  };
  const toggleEverySize = async (): Promise<void> => {
    if (hasActiveSize && !(await confirm(deactivateSkuConfirm(`all ${item.skus.length} sizes of ${name}`)))) return;
    await apply(statusChanges(item.skus, hasActiveSize ? 'INACTIVE' : 'ACTIVE'), `${code} is ${hasActiveSize ? 'inactive' : 'active'}.`);
  };
  const addSize = (): void => {
    const size = tinSizeLabelOf(newSize ?? '');
    if (!size) return setSizeError(TIN_SIZE_HINT);
    if (item.skus.some((sku) => sku.size_label?.toUpperCase() === size)) return setSizeError(`${size} is already here.`);
    setSizeError(null);
    create.mutate(
      {
        code: `${code}-${size}`,
        name: `${name} ${size}`,
        category: first.category,
        subCategory: first.sub_category ?? undefined,
        uom: first.uom ?? 'UNIT',
        ...(first.companySide ? { companySide: first.companySide } : {}),
        baseModel: code,
        sizeCode: size,
        sizeLabel: size,
      },
      {
        onSuccess: (created) => {
          setNewSize(null);
          void notify({ title: `${created.code} created and active.` });
        },
        onError: (cause) => setSizeError(userErrorText(cause, 'Could not create the size.')),
      },
    );
  };

  return (
    <div className={styles.drawerBackdrop} onClick={() => void requestClose()}>
      <aside ref={drawerRef} tabIndex={-1} className={`${styles.drawer} focus:outline-none`} role="dialog" aria-modal="true" aria-label={`Item ${code}`} onClick={(event) => event.stopPropagation()}>
        <header className={styles.drawerHeader}>
          <div className="flex min-w-0 items-center gap-3">
            <SkuThumb row={first} size={44} />
            <div className="min-w-0">
              <h2 className={`${styles.drawerTitle} truncate`}>{code}</h2>
              <SkuItemStatusBadge item={item} />
            </div>
          </div>
          <button type="button" aria-label="Close" className={`${styles.iconBtn} min-h-11 min-w-11 items-center justify-center`} onClick={() => void requestClose()}><X size={16} strokeWidth={1.75} /></button>
        </header>
        <div className={`${styles.drawerBody} space-y-5`}>
          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">{item.skus.length} size{item.skus.length === 1 ? '' : 's'}</h3>
            <ul className="divide-y divide-border-subtle rounded-md border border-border bg-surface">
              {item.skus.map((sku) => (
                <li key={sku.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-[13px]">
                  <SizeButton sku={sku} onOpen={onOpenSize} />
                  <span className="min-w-0 flex-1 break-words font-money">{sku.code}</span>
                  {showCost && (
                    <span className="whitespace-nowrap font-semibold">
                      {sku.mainCostSen != null ? fmtSen(sku.mainCostSen) : <span className="text-ink-muted">-</span>}
                      {sku.mainSupplierName !== 'Customer' && costMarker((sku.mainCostSen ?? 0) > 0 ? 'ok' : 'empty')}
                    </span>
                  )}
                  <SkuStatusBadge row={sku} />
                </li>
              ))}
            </ul>
            {newSize === null ? (
              <Button variant="secondary" className="max-sm:min-h-11" onClick={() => setNewSize('')}><Plus size={14} strokeWidth={1.75} /> Add size</Button>
            ) : (
              <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); addSize(); }}>
                <span className="w-24"><TinSizeInput autoFocus aria-label="New size in litres" placeholder="10" className={`${styles.fieldInput} w-full max-sm:min-h-11`} litres={newSize} onLitresChange={(typedLitres) => { setNewSize(typedLitres); setSizeError(null); }} /></span>
                <span className="min-w-0 break-words font-money text-[13px] text-ink-secondary">{code}-{tinSizeLabelOf(newSize) ?? '10L'}</span>
                <Button type="submit" variant="primary" className="max-sm:min-h-11" disabled={create.isPending}>{create.isPending ? 'Adding…' : 'Add'}</Button>
                <Button type="button" variant="secondary" className="max-sm:min-h-11" onClick={() => { setNewSize(null); setSizeError(null); }}>Cancel</Button>
              </form>
            )}
            {sizeError && <p role="alert" className="text-[12px] text-err">{sizeError}</p>}
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">Shared by every size</h3>
            <div className={`${styles.formGrid} max-sm:[&_input]:min-h-11 max-sm:[&_select]:min-h-11`}>
              <label className={`${styles.field} ${styles.formGridFull}`}>
                <span className={styles.fieldLabel}>Name *</span>
                <input aria-label="Name" className={styles.fieldInput} value={draft.name ?? name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Sub-category *</span>
                <select aria-label="Sub-category" className={styles.fieldSelect} value={sub ?? ''} onChange={(event) => setDraft({ ...draft, sub: event.target.value || null })}>
                  <option value="">Choose…</option>
                  {catalog.pickable(group, sub).map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
                </select>
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>UOM</span>
                <UomSelect value={uom} onChange={(value) => setDraft({ ...draft, uom: value })} keep={first.uom} />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Branding</span>
                <select aria-label="Branding" className={styles.fieldInput} value={side ?? ''} onChange={(event) => setDraft({ ...draft, side: event.target.value === 'conts' || event.target.value === 'dream_crafter' ? event.target.value : null })}>
                  <option value="">All (open to everyone)</option>
                  <option value="conts">The Conts</option>
                  <option value="dream_crafter">Dream Crafter</option>
                </select>
              </label>
            </div>
            {error && <p role="alert" className="text-[12px] text-err">{error}</p>}
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">Photos</h3>
            <SkuPhotoSection productId={first.id} productName={first.name} category={first.category} />
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">Status</h3>
            <Button variant="secondary" className="max-sm:min-h-11" onClick={() => void toggleEverySize()} disabled={isSaving}>
              {hasActiveSize ? 'Make every size inactive' : 'Make every size active'}
            </Button>
          </section>
        </div>
        <footer className={styles.drawerFooter}>
          <Button variant="secondary" className="max-sm:min-h-11" onClick={() => void requestClose()}>Close</Button>
          <Button variant="primary" className="max-sm:min-h-11" onClick={saveShared} disabled={changes.length === 0 || isSaving}>
            {isSaving ? 'Saving…' : 'Save'}
          </Button>
        </footer>
      </aside>
    </div>
  );
}
