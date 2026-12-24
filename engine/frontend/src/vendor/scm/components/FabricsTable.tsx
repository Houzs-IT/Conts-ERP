import { useState } from 'react';
import { Check, X, Trash2 } from 'lucide-react';
import {
  useUpdateFabricTier,
  useUpdateFabricSupplierCode,
  useUpdateFabricDescription,
  useUpdateFabricSeries,
  useUpdateFabricActive,
  useDeleteFabric,
  useUpdateFabricUse,
  FABRIC_USES,
  isFabricForUse,
  type FabricTier,
  type FabricTierField,
  type FabricTrackingRow,
} from '../lib/fabric-queries';
import { DataGridCompat, type GridColumn } from '../../../components/DataGridCompat';
import { useConfirm } from './ConfirmDialog';
import styles from '../../../pages/scm-v2/FabricTracking.module.css';

const TIER_NEXT: Record<FabricTier, FabricTier> = {
  PRICE_1: 'PRICE_2',
  PRICE_2: 'PRICE_1',
  PRICE_3: 'PRICE_1',
};

const tierShort = (t: FabricTier | null): string =>
  t ? `Price ${t.replace('PRICE_', '')}` : '—';

const TierCell = ({ row, field, tier }: {
  row: FabricTrackingRow; field: FabricTierField; tier: FabricTier | null;
}) => {
  const updateTier = useUpdateFabricTier();
  const askConfirm = useConfirm();
  const next = TIER_NEXT[tier ?? 'PRICE_2'];
  const label = field === 'sofaPriceTier' ? 'Sofa' : field === 'curtainPriceTier' ? 'Curtain' : 'Bedframe';
  return (
    <button
      type="button"
      className={styles.tierPicker}
      onClick={async () => {
        if (await askConfirm({
          title: 'Change tier?',
          body: `Set this fabric's ${label} tier to ${tierShort(next)}?${field === 'curtainPriceTier' ? '' : ' This changes its price.'}`,
          confirmLabel: 'Change',
        })) {
          updateTier.mutate({ id: row.id, field, tier: next });
        }
      }}
      title="Change the price tier (asks to confirm)"
    >
      {tierShort(tier)}
    </button>
  );
};

const ActiveCell = ({ row }: { row: FabricTrackingRow }) => {
  const update = useUpdateFabricActive();
  const askConfirm = useConfirm();
  const isActive = row.is_active !== false;
  return (
    <button
      type="button"
      className={styles.activeToggle}
      onClick={async () => {
        if (await askConfirm({
          title: isActive ? 'Deactivate fabric?' : 'Reactivate fabric?',
          body: isActive
            ? 'It will be hidden from fabric pickers for new entries. Existing documents keep showing it.'
            : 'It will appear in fabric pickers again.',
          confirmLabel: isActive ? 'Deactivate' : 'Reactivate',
          danger: isActive,
        })) {
          update.mutate({ id: row.id, isActive: !isActive });
        }
      }}
      disabled={update.isPending}
      title="Active fabrics show in pickers for new entries (asks to confirm)"
      style={{ color: isActive ? 'var(--c-green, #1a7a3a)' : 'var(--fg-muted)' }}
    >
      {isActive ? 'Active' : 'Inactive'}
    </button>
  );
};

const fabricUseSummary = (fabric: FabricTrackingRow): string =>
  FABRIC_USES.filter((use) => isFabricForUse(fabric, use.column)).map((use) => use.label).join(', ') || 'None';

const UsesCell = ({ row }: { row: FabricTrackingRow }) => {
  const updateUse = useUpdateFabricUse();
  const askConfirm = useConfirm();
  const tickedUseCount = FABRIC_USES.filter((use) => isFabricForUse(row, use.column)).length;
  return (
    <div className={styles.useToggles}>
      {FABRIC_USES.map((use) => {
        const isForUse = isFabricForUse(row, use.column);
        const isLastTicked = isForUse && tickedUseCount === 1;
        const lineName = use.label.toLowerCase();
        return (
          <button
            key={use.field}
            type="button"
            className={styles.useToggle}
            aria-pressed={isForUse}
            disabled={updateUse.isPending || isLastTicked}
            onClick={async () => {
              if (await askConfirm({
                title: isForUse ? `Hide on ${lineName} lines?` : `Show on ${lineName} lines?`,
                body: isForUse
                  ? `${row.fabric_code} will no longer be offered in the fabric picker on ${lineName} lines. Existing documents keep it.`
                  : `${row.fabric_code} will be offered in the fabric picker on ${lineName} lines.`,
                confirmLabel: isForUse ? 'Hide' : 'Show',
              })) {
                updateUse.mutate({ id: row.id, fabricCode: row.fabric_code, field: use.field, isForUse: !isForUse });
              }
            }}
            title={isLastTicked
              ? 'A fabric needs at least one use. Deactivate it instead.'
              : isForUse ? `Shown on ${lineName} lines. Click to hide.` : `Hidden on ${lineName} lines. Click to show.`}
          >
            {use.label}
          </button>
        );
      })}
    </div>
  );
};

const DeleteCell = ({ row }: { row: FabricTrackingRow }) => {
  const deleteFabric = useDeleteFabric();
  const askConfirm = useConfirm();
  return (
    <button
      type="button"
      className={styles.iconBtn}
      onClick={async () => {
        if (await askConfirm({
          title: `Delete fabric ${row.fabric_code}?`,
          body: 'This cannot be undone.',
          confirmLabel: 'Delete',
          danger: true,
        })) {
          deleteFabric.mutate(row.id);
        }
      }}
      title="Delete fabric"
      style={{ color: 'var(--c-festive-b, #B8331F)' }}
      disabled={deleteFabric.isPending}
    >
      <Trash2 size={14} strokeWidth={1.75} />
    </button>
  );
};

const sofaTier = (r: FabricTrackingRow): FabricTier | null => r.sofa_price_tier ?? r.price_tier;
const bedTier = (r: FabricTrackingRow): FabricTier | null => r.bedframe_price_tier ?? r.price_tier;
const curtainTier = (fabric: FabricTrackingRow): FabricTier | null => fabric.curtain_price_tier;

const FABRIC_COLUMNS: GridColumn<FabricTrackingRow>[] = [
  {
    key: 'code',
    label: 'Code',
    width: 150,
    accessor: (r) => <span className={styles.codeChip}>{r.fabric_code}</span>,
    searchValue: (r) => `${r.fabric_code} ${r.supplier_code ?? ''}`,
    filterValue: (r) => r.fabric_code,
    sortFn: (a, b) => (a.fabric_code ?? '').localeCompare(b.fabric_code ?? ''),
  },
  {
    key: 'series',
    label: 'Series',
    width: 180,
    accessor: (r) => <SeriesCell id={r.id} value={r.series ?? ''} />,
    searchValue: (r) => r.series ?? '',
    filterValue: (r) => r.series ?? '',
    sortFn: (a, b) => (a.series ?? '').localeCompare(b.series ?? ''),
  },
  {
    key: 'description',
    label: 'Description',
    width: 240,
    accessor: (r) => <DescriptionCell id={r.id} value={r.fabric_description ?? ''} />,
    searchValue: (r) => r.fabric_description ?? '',
    filterValue: (r) => r.fabric_description ?? '',
    sortFn: (a, b) => (a.fabric_description ?? '').localeCompare(b.fabric_description ?? ''),
  },
  {
    key: 'supplierCode',
    label: 'Supplier Code',
    width: 160,
    accessor: (r) => <SupplierCodeCell id={r.id} value={r.supplier_code ?? ''} />,
    searchValue: (r) => r.supplier_code ?? '',
    filterValue: (r) => r.supplier_code ?? '',
    sortFn: (a, b) => (a.supplier_code ?? '').localeCompare(b.supplier_code ?? ''),
  },
  {
    key: 'sofaTier',
    label: 'Sofa Tier',
    width: 110,
    accessor: (r) => <TierCell row={r} field="sofaPriceTier" tier={sofaTier(r)} />,
    searchValue: (r) => tierShort(sofaTier(r)),
    filterValue: (r) => tierShort(sofaTier(r)),
    sortFn: (a, b) => tierShort(sofaTier(a)).localeCompare(tierShort(sofaTier(b))),
  },
  {
    key: 'bedframeTier',
    label: 'Bedframe Tier',
    width: 110,
    accessor: (r) => <TierCell row={r} field="bedframePriceTier" tier={bedTier(r)} />,
    searchValue: (r) => tierShort(bedTier(r)),
    filterValue: (r) => tierShort(bedTier(r)),
    sortFn: (a, b) => tierShort(bedTier(a)).localeCompare(tierShort(bedTier(b))),
  },
  {
    key: 'curtainTier',
    label: 'Curtain Tier',
    width: 110,
    accessor: (fabric) => <TierCell row={fabric} field="curtainPriceTier" tier={curtainTier(fabric)} />,
    searchValue: (fabric) => tierShort(curtainTier(fabric)),
    filterValue: (fabric) => tierShort(curtainTier(fabric)),
    sortFn: (left, right) => tierShort(curtainTier(left)).localeCompare(tierShort(curtainTier(right))),
  },
  {
    key: 'usedFor',
    label: 'Used for',
    width: 230,
    accessor: (fabric) => <UsesCell row={fabric} />,
    searchValue: fabricUseSummary,
    filterValue: fabricUseSummary,
    sortFn: (left, right) => fabricUseSummary(left).localeCompare(fabricUseSummary(right)),
  },
  {
    key: 'active',
    label: 'Active',
    width: 80,
    accessor: (r) => <ActiveCell row={r} />,
    searchValue: (r) => (r.is_active !== false ? 'Yes' : 'No'),
    filterValue: (r) => (r.is_active !== false ? 'Yes' : 'No'),
    sortFn: (a, b) => Number(b.is_active !== false) - Number(a.is_active !== false),
  },
  {
    key: 'actions',
    label: '',
    width: 48,
    minWidth: 48,
    align: 'right',
    sortable: false,
    groupable: false,
    accessor: (r) => <DeleteCell row={r} />,
    searchValue: () => '',
  },
];

export const FabricsTable = ({
  rows,
  isLoading,
  error,
}: {
  rows: FabricTrackingRow[];
  isLoading: boolean;
  error: unknown;
  showHeader?: boolean;
}) => (
  <>
    {error && !isLoading && (
      <div className={styles.bannerWarn}>
        <strong>Failed to load fabrics.</strong>{' '}
        {error instanceof Error ? error.message : 'Something went wrong.'}
      </div>
    )}

    <DataGridCompat
      rows={rows}
      columns={FABRIC_COLUMNS}
      storageKey="dg-fabrics-converter"
      exportName="Fabrics"
      rowKey={(r) => r.id}
      searchPlaceholder="Filter visible fabrics…"
      groupBanner={false}
      isLoading={isLoading}
      emptyMessage='No fabrics yet — click "+ New Fabric" to add one.'
    />
  </>
);

const DescriptionCell = ({ id, value }: { id: string; value: string }) => {
  const update = useUpdateFabricDescription();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === value.trim()) {
      setEditing(false);
      return;
    }
    update.mutate(
      { id, description: trimmed.length ? trimmed : null },
      { onSettled: () => setEditing(false) },
    );
  };

  const cancel = () => { setDraft(value); setEditing(false); };

  if (!editing) {
    return (
      <button
        type="button"
        className={value ? styles.supplierCodeChip : styles.supplierCodeEmpty}
        onClick={() => { setDraft(value); setEditing(true); }}
        title="Click to edit description"
        style={{ width: '100%', textAlign: 'left' }}
      >
        {value || '+ Add description'}
      </button>
    );
  }

  return (
    <span className={styles.supplierCodeEditor}>
      <input
        autoFocus
        className={styles.supplierCodeInput}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') cancel();
        }}
        onBlur={cancel}
        style={{ minWidth: 220 }}
      />
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={commit} title="Save">
        <Check size={14} strokeWidth={1.75} />
      </button>
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={cancel} title="Cancel">
        <X size={14} strokeWidth={1.75} />
      </button>
    </span>
  );
};

const SeriesCell = ({ id, value }: { id: string; value: string }) => {
  const update = useUpdateFabricSeries();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === value.trim()) { setEditing(false); return; }
    update.mutate(
      { id, series: trimmed.length ? trimmed : null },
      { onSettled: () => setEditing(false) },
    );
  };

  const cancel = () => { setDraft(value); setEditing(false); };

  if (!editing) {
    return (
      <button
        type="button"
        className={value ? styles.supplierCodeChip : styles.supplierCodeEmpty}
        onClick={() => { setDraft(value); setEditing(true); }}
        title="Click to edit series"
        style={{ width: '100%', textAlign: 'left' }}
      >
        {value || '+ Add series'}
      </button>
    );
  }

  return (
    <span className={styles.supplierCodeEditor}>
      <input
        autoFocus
        className={styles.supplierCodeInput}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') cancel();
        }}
        onBlur={cancel}
        style={{ minWidth: 180 }}
      />
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={commit} title="Save">
        <Check size={14} strokeWidth={1.75} />
      </button>
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={cancel} title="Cancel">
        <X size={14} strokeWidth={1.75} />
      </button>
    </span>
  );
};

const SupplierCodeCell = ({ id, value }: { id: string; value: string }) => {
  const update = useUpdateFabricSupplierCode();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === value.trim()) { setEditing(false); return; }
    update.mutate(
      { id, supplierCode: trimmed.length ? trimmed : null },
      { onSettled: () => setEditing(false) },
    );
  };

  const cancel = () => { setDraft(value); setEditing(false); };

  if (!editing) {
    return (
      <button
        type="button"
        className={value ? styles.supplierCodeChip : styles.supplierCodeEmpty}
        onClick={() => { setDraft(value); setEditing(true); }}
        title="Click to edit the supplier's code for this fabric"
        style={{ width: '100%', textAlign: 'left' }}
      >
        {value || '+ Add supplier code'}
      </button>
    );
  }

  return (
    <span className={styles.supplierCodeEditor}>
      <input
        autoFocus
        className={styles.supplierCodeInput}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') cancel();
        }}
        onBlur={cancel}
        style={{ minWidth: 160 }}
      />
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={commit} title="Save">
        <Check size={14} strokeWidth={1.75} />
      </button>
      <button type="button" className={styles.iconBtn} onMouseDown={(e) => e.preventDefault()} onClick={cancel} title="Cancel">
        <X size={14} strokeWidth={1.75} />
      </button>
    </span>
  );
};
