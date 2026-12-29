/* New SKU for the renovation catalog: code, name, group, sub-category (a Works
   SKU's trade), unit and description. Prices live on the quotation / SO line and
   cost on the supplier binding, so none are asked here. A photo-group SKU is
   created INACTIVE and the drawer says it needs a photo; Works / Service SKUs are
   active at once. */
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../../components/Button';
import { useNotify } from '../../../vendor/scm/components/NotifyDialog';
import { useCreateMfgProduct, type MfgCategory } from '../../../vendor/scm/lib/mfg-products-queries';
import { genericSkus, type CatalogGroup } from '../../../vendor/shared/renovation-catalog';
import { useRenovationCatalog } from '../../../vendor/scm/lib/renovation-catalog-queries';
import { CatalogCategoryPicker } from './CatalogCategoryPicker';
import { UomSelect } from './UomSelect';
import { PieceCoversField } from './PieceCoversField';
import { PAINT_SUB_CATEGORY, readCoverageDraft, startCoverageDraft } from './pieceCoverage';
import { TinSizeInput } from '../../../vendor/scm/components/TinSizeInput';
import { TIN_SIZE_HINT, isSoldByLitreContainer, tinSizeLabelOf } from '../../../vendor/scm/lib/sku-items';
import { MISSING_FIELD_STYLE, missingFieldsMessage, scrollToFirstMissing } from '../../../lib/missingFields';
import styles from '../Products.module.css';
import { userErrorText } from '../../../lib/error-sentences';

const defaultUom = (sub: string | null) => sub === PAINT_SUB_CATEGORY ? 'CAN' : genericSkus().find((g) => g.sub === sub)?.uom ?? 'UNIT';

export function RenovationNewSku({
  initialGroup,
  initialSub,
  onClose,
  onCreated,
}: {
  initialGroup: CatalogGroup | null;
  initialSub: string | null;
  onClose: () => void;
  onCreated: (created: { id: string; code: string }) => void;
}) {
  const create = useCreateMfgProduct();
  const notify = useNotify();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [group, setGroup] = useState<CatalogGroup>(initialGroup ?? 'WORKS');
  const [sub, setSub] = useState<string | null>(initialSub);
  const [uom, setUom] = useState(defaultUom(initialSub));
  const [uomTouched, setUomTouched] = useState(false);
  const [branding, setBranding] = useState<'conts' | 'dream_crafter' | null>(null);
  const [litres, setLitres] = useState('');
  // A trade's default unit may have been hidden under Units; a new SKU then starts on UNIT.
  const catalog = useRenovationCatalog();
  const pickable = catalog.pickableUoms(null);
  const unit = pickable.some((u) => u.code === uom) ? uom : 'UNIT';
  const canHaveSize = group === 'RAW' && isSoldByLitreContainer(unit);
  const hasSize = canHaveSize && litres !== '';
  const size = hasSize ? tinSizeLabelOf(litres) : null;
  const [error, setError] = useState<string | null>(null);
  /* Every missing field at once, marked at the field, and the sentence follows what is typed (walk W3-11: one message at
     a time at the bottom, still there after the code was filled). */
  const [tried, setTried] = useState(false);
  const needsSub = catalog.pickable(group).length > 0;
  const lacking = [!code.trim() && 'Code', !name.trim() && 'Name', needsSub && !sub && (group === 'WORKS' ? 'Trade' : 'Sub-category')];
  const lackingMessage = tried ? missingFieldsMessage(lacking) : null;
  const bodyRef = useRef<HTMLDivElement>(null);
  const [coverageDraft, setCoverageDraft] = useState(() => startCoverageDraft(null));
  const typedCoverage = readCoverageDraft(coverageDraft);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { if (attempt) scrollToFirstMissing(bodyRef.current); }, [attempt]);
  const markIf = (bad: boolean) => (tried && bad ? { 'aria-invalid': true as const, style: MISSING_FIELD_STYLE } : {});

  const submit = () => {
    setError(null);
    setTried(true);
    if (missingFieldsMessage(lacking)) { setAttempt((n) => n + 1); return; }
    if (hasSize && !size) { setError(TIN_SIZE_HINT); return; }
    if (group === 'RAW' && typedCoverage.message) { setError(`One piece covers: ${typedCoverage.message}`); return; }
    create.mutate(
      {
        code: size ? `${code.trim()}-${size}` : code.trim(),
        name: size ? `${name.trim()} ${size}` : name.trim(),
        ...(size ? { baseModel: code.trim(), sizeCode: size, sizeLabel: size } : {}),
        category: group as MfgCategory,
        subCategory: sub ?? undefined,
        uom: unit,
        description: description.trim() || undefined,
        ...(branding ? { companySide: branding } : {}),
        ...(group === 'RAW' && typedCoverage.coverage ? { pieceCoverage: typedCoverage.coverage } : {}),
      },
      {
        onSuccess: (res) => {
          void notify({ title: `${res.code} created and active.` });
          onCreated({ id: res.id, code: res.code });
        },
        onError: (error) => setError(userErrorText(error, 'Could not create the SKU.')),
      },
    );
  };

  return (
    <div className={styles.drawerBackdrop} onClick={onClose}>
      <aside className={styles.drawer} role="dialog" aria-label="New SKU" onClick={(e) => e.stopPropagation()}>
        <header className={styles.drawerHeader}>
          <h2 className={styles.drawerTitle}>New SKU</h2>
          <button type="button" aria-label="Close" className={styles.iconBtn} onClick={onClose}><X size={16} strokeWidth={1.75} /></button>
        </header>
        <div ref={bodyRef} className={styles.drawerBody}>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Code *</span>
              <input aria-label="Code" className={styles.fieldInput} value={code} onChange={(e) => { setCode(e.target.value); setError(null); }} {...markIf(!code.trim())} />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Name *</span>
              <input aria-label="Name" className={styles.fieldInput} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} {...markIf(!name.trim())} />
            </label>
            <CatalogCategoryPicker
              idPrefix="new-sku"
              group={group}
              sub={sub}
              subMissing={tried && needsSub && !sub}
              onChange={(n) => {
                setGroup(n.group);
                setSub(n.sub);
                if (!uomTouched) setUom(defaultUom(n.sub));
              }}
            />
            <label className={styles.field}>
              <span className={styles.fieldLabel}>UOM</span>
              <UomSelect value={unit} keep={null} onChange={(v) => { setUom(v); setUomTouched(true); }} />
            </label>
            {canHaveSize && (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Size of one (optional)</span>
                <TinSizeInput aria-label="Size in litres" className={styles.fieldInput} litres={litres} onLitresChange={(typedLitres) => { setLitres(typedLitres); setError(null); }} />
                {size && code.trim() && <span className="break-words font-money text-[12px] text-ink-secondary">Code will be {code.trim()}-{size}</span>}
              </label>
            )}
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Branding</span>
              <select aria-label="Branding" className={styles.fieldInput} value={branding ?? ''} onChange={(e) => setBranding(e.target.value === 'conts' || e.target.value === 'dream_crafter' ? e.target.value : null)}>
                <option value="">All (open to everyone)</option>
                <option value="conts">The Conts</option>
                <option value="dream_crafter">Dream Crafter</option>
              </select>
            </label>
            {group === 'RAW' && <PieceCoversField draft={coverageDraft} sub={sub} isFullRow={!canHaveSize} onChange={(typedDraft) => { setCoverageDraft(typedDraft); setError(null); }} />}
            <label className={`${styles.field} ${styles.formGridFull}`}>
              <span className={styles.fieldLabel}>Description</span>
              <input aria-label="Description" className={styles.fieldInput} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
          </div>
          {(lackingMessage ?? error) && <p role="alert" className="mt-3 text-[12px] text-red-700">{lackingMessage ?? error}</p>}
        </div>
        <footer className={styles.drawerFooter}>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create SKU'}
          </Button>
        </footer>
      </aside>
    </div>
  );
}
