import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@2990s/design-system';
import {
  useCreateDpOrder,
  useScheduleDelivery,
  DP_ENTRY_MENU,
  type DpOrderCreate,
} from '../lib/delivery-planning-queries';
import { useMfgSalesOrdersPaged } from '../lib/sales-order-queries';
import { useSuppliers, useSupplierDetail } from '../lib/suppliers-queries';
import { useLorries } from '../lib/lorries-queries';
import { useStockTransfers } from '../lib/stock-queries';
import { useWarehouses } from '../lib/inventory-queries';
import { SearchableSelect } from './SearchableSelect';
import { useNotify } from './NotifyDialog';
import { api } from '../../../api/client';
import { useProjectSearch } from '../../../lib/projectSearch';
import styles from '../../../pages/scm-v2/Suppliers.module.css';
import { DateField } from "./DateField";
import { ADDRESS_LINE_1_LABEL, ADDRESS_LINE_2_LABEL } from '../../../lib/addressLineCopy';

const ICON = { size: 16, strokeWidth: 1.75 } as const;

function sourceMeta(jobType: DpOrderCreate['jobType']): { label: string; hint: string; kind: 'so' | 'supplier' | 'project' | 'assr' | 'workshop' | 'transfer' | 'none' } {
  switch (jobType) {
    case 'SUPPLIER_PICKUP': return { label: 'Supplier', hint: 'supplier id — party auto-fills from the supplier master', kind: 'supplier' };
    case 'SETUP':
    case 'DISMANTLE': return { label: 'Project / venue', hint: 'PMS project id — venue + PIC auto-fill', kind: 'project' };
    case 'SERVICE': return { label: 'Service case', hint: 'service case id — customer auto-fills', kind: 'assr' };
    case 'LORRY_SERVICE': return { label: 'Workshop', hint: 'workshop id — name, contact + address auto-fill from the workshop master', kind: 'workshop' };
    case 'TRANSFER': return { label: 'Stock transfer', hint: 'transfer id — the destination warehouse auto-fills from the document', kind: 'transfer' };
    default: return { label: 'Sales order', hint: 'SO No. — customer auto-fills (optional)', kind: 'so' };
  }
}

type ProjectPickRow = {
  id: number;
  code: string | null;
  name: string | null;
  venue: string | null;
  organizer: string | null;
  state: string | null;
};

type AssrPickRow = {
  id: number;
  assr_no: string;
  doc_no: string | null;
  customer_name: string | null;
  inspection_by?: string | null;
};

type WorkshopPickRow = {
  id: string;
  code: string | null;
  name: string | null;
  contactName: string | null;
  contactPhone: string | null;
  officePhone: string | null;
  address: string | null;
  isActive: boolean;
};

export const NewDpOrderDrawer = ({ onClose }: { onClose: () => void }) => {
  const create = useCreateDpOrder();
  const schedule = useScheduleDelivery();
  const notify = useNotify();

  const [entryKey, setEntryKey] = useState<string>(DP_ENTRY_MENU[0].key);
  const entry = DP_ENTRY_MENU.find((e) => e.key === entryKey) ?? DP_ENTRY_MENU[0];
  const isSchedule = entry.mode === 'schedule';

  const [docId, setDocId] = useState('');
  const [jobDate, setJobDate] = useState('');

  const [form, setForm] = useState({
    jobType: 'SETUP' as DpOrderCreate['jobType'],
    source: '',
    lorryId: '',
    warehouseId: '',
    partyName: '', contactName: '', contactPhone: '',
    address1: '', address2: '', address3: '', address4: '',
    city: '', postcode: '', state: '',
    requestedDate: '', remark: '',
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((s) => ({ ...s, [k]: v }));

  const src = sourceMeta(form.jobType);

  const soQ = useMfgSalesOrdersPaged({ page: 1, pageSize: 200, sort: '-so_date' });
  const assrQ = useQuery<{ data: AssrPickRow[] }>({
    queryKey: ['dp-assr-pick'],
    queryFn: () => api.get<{ data: AssrPickRow[] }>('/api/assr?page=1&per_page=200&exclude_stage=completed'),
    enabled: isSchedule && entry.scheduleType === 'assr',
    staleTime: 60_000,
  });

  const soOptions = useMemo(
    () => ((soQ.data?.salesOrders ?? []) as Array<Record<string, unknown>>).map((s) => ({
      value: String(s.doc_no ?? ''),
      label: `${String(s.doc_no ?? '')}${s.debtor_name ? ` — ${String(s.debtor_name)}` : ''}`,
    })).filter((o) => o.value !== ''),
    [soQ.data],
  );
  const assrOptions = useMemo(
    () => (assrQ.data?.data ?? []).map((a) => ({
      value: String(a.id),
      label: `${a.assr_no}${a.customer_name ? ` — ${a.customer_name}` : ''}${a.doc_no ? ` · ${a.doc_no}` : ''}`,
    })),
    [assrQ.data],
  );

  const suppliersQ = useSuppliers(undefined);
  const suppliersEnabled = src.kind === 'supplier';
  const [projectTerm, setProjectTerm] = useState('');
  const projectsQ = useProjectSearch<ProjectPickRow>(projectTerm, src.kind === 'project');

  const supplierOptions = useMemo(
    () => (suppliersQ.data ?? []).map((s) => ({ value: s.id, label: `${s.name} (${s.code})` })),
    [suppliersQ.data],
  );
  const projectOptions = useMemo(() => {
    const label = (p: ProjectPickRow) => `${p.code ?? p.id} — ${p.name ?? ''}${p.venue ? ` · ${p.venue}` : ''}`;
    const opts = projectsQ.rows.map((p) => ({ value: String(p.id), label: label(p) }));
    const chosen = src.kind === 'project' ? projectsQ.byId(form.source) : undefined;
    if (chosen && !opts.some((o) => o.value === String(chosen.id))) opts.unshift({ value: String(chosen.id), label: label(chosen) });
    return opts;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- byId reads the hook's cache of the rows listed
  }, [projectsQ.rows, form.source, src.kind]);

  const workshopsQ = useQuery<{ workshops: WorkshopPickRow[] }>({
    queryKey: ['dp-workshop-pick'],
    queryFn: () => api.get<{ workshops: WorkshopPickRow[] }>('/api/fleet-maintenance/workshops'),
    enabled: src.kind === 'workshop',
    staleTime: 60_000,
  });
  const lorriesQ = useLorries({ fleet: 'internal' });

  const workshopOptions = useMemo(
    () => (workshopsQ.data?.workshops ?? [])
      .filter((w) => w.isActive)
      .map((w) => ({ value: w.id, label: `${w.name ?? w.code ?? w.id}${w.code ? ` (${w.code})` : ''}` })),
    [workshopsQ.data],
  );
  const lorryOptions = useMemo(
    () => (lorriesQ.data ?? [])
      .filter((l) => l.active !== false)
      .map((l) => ({ value: l.id, label: l.plate })),
    [lorriesQ.data],
  );

  const transfersQ = useStockTransfers({ status: 'POSTED' });
  const warehousesQ = useWarehouses();

  const transferOptions = useMemo(
    () => (transfersQ.data ?? []).map((t) => ({
      value: t.id,
      label: `${t.transfer_no} — ${t.from_warehouse?.code ?? '?'} → ${t.to_warehouse?.code ?? '?'}${t.transfer_date ? ` · ${t.transfer_date}` : ''}`,
    })),
    [transfersQ.data],
  );
  const warehouseOptions = useMemo(
    () => (warehousesQ.data ?? []).map((w) => ({
      value: w.id,
      label: `${w.code}${w.name && w.name !== w.code ? ` — ${w.name}` : ''}`,
    })),
    [warehousesQ.data],
  );

  const pickedSupplierId = src.kind === 'supplier' && form.source ? form.source : null;
  const supplierDetailQ = useSupplierDetail(pickedSupplierId);
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  useEffect(() => {
    const row = supplierDetailQ.data?.supplier as (Record<string, unknown> & { id?: string }) | undefined;
    if (!row || !pickedSupplierId || row.id !== pickedSupplierId || prefilledFor === pickedSupplierId) return;
    const t = (v: unknown): string => (v == null ? '' : String(v).trim());
    const structured = [row.address1, row.address2, row.address3, row.address4].some((v) => t(v) !== '');
    setForm((s) => ({
      ...s,
      partyName: t(row.name),
      contactName: t(row.contact_person) || t(row.attention),
      contactPhone: t(row.phone) || t(row.mobile),
      address1: structured ? t(row.address1) : t(row.address),
      address2: structured ? t(row.address2) : '',
      address3: structured ? t(row.address3) : '',
      address4: structured ? t(row.address4) : '',
      city: t(row.city),
      postcode: t(row.postcode),
      state: t(row.state),
    }));
    setPrefilledFor(pickedSupplierId);
  }, [supplierDetailQ.data, pickedSupplierId, prefilledFor]);

  const pickProject = (id: string) => {
    set('source', id);
    const p = projectsQ.byId(id);
    if (!p) return;
    setForm((s) => ({
      ...s,
      source: id,
      partyName: (p.venue ?? p.organizer ?? '').trim(),
      state: (p.state ?? '').trim(),
    }));
  };

  const pickWorkshop = (id: string) => {
    const w = (workshopsQ.data?.workshops ?? []).find((r) => r.id === id);
    setForm((s) => ({
      ...s,
      source: id,
      partyName: (w?.name ?? '').trim(),
      contactName: (w?.contactName ?? '').trim(),
      contactPhone: (w?.contactPhone ?? w?.officePhone ?? '').trim(),
      address1: (w?.address ?? '').trim(),
      address2: '', address3: '', address4: '',
      city: '', postcode: '', state: '',
    }));
  };

  const applyWarehouse = (id: string, prev: typeof form): typeof form => {
    const w = (warehousesQ.data ?? []).find((r) => r.id === id);
    return {
      ...prev,
      warehouseId: id,
      partyName: (w?.name ?? w?.code ?? '').trim(),
      contactName: '', contactPhone: '',
      address1: (w?.location ?? '').trim(),
      address2: '', address3: '', address4: '',
      city: (w?.city ?? '').trim(),
      postcode: (w?.postcode ?? '').trim(),
      state: (w?.state ?? '').trim(),
    };
  };
  const pickWarehouse = (id: string) => setForm((s) => applyWarehouse(id, s));

  const pickTransfer = (id: string) => {
    const t = (transfersQ.data ?? []).find((r) => r.id === id);
    const dest = t?.to_warehouse_id ?? '';
    setForm((s) => (dest ? applyWarehouse(dest, { ...s, source: id }) : { ...s, source: id }));
  };

  const submitSchedule = () => {
    if (!isSchedule || !docId || !jobDate) return;
    schedule.mutate(
      entry.scheduleType === 'assr'
        ? { type: 'assr', id: docId, scheduleDate: jobDate, jobKind: entry.jobKind }
        : { type: 'so', id: docId, scheduleDate: jobDate },
      {
        onSuccess: () => {
          notify({
            title: 'Job scheduled',
            body: `${entry.label} on ${jobDate}. It is on the board — assign a lorry and crew there.`,
          });
          onClose();
        },
        onError: (err) => notify({
          title: 'Could not schedule',
          body: err instanceof Error ? err.message : 'Something went wrong.',
          tone: 'error',
        }),
      },
    );
  };

  const submit = () => {
    if (isSchedule) { submitSchedule(); return; }
    const body: DpOrderCreate = { jobType: form.jobType };
    const ref = form.source.trim();
    if (ref) {
      if (src.kind === 'supplier') body.supplierId = ref;
      else if (src.kind === 'project') body.projectId = Number(ref) || undefined;
      else if (src.kind === 'assr') body.assrCaseId = Number(ref) || undefined;
      else if (src.kind === 'workshop') body.workshopId = ref;
      else if (src.kind === 'transfer') body.stockTransferId = ref;
      else if (src.kind === 'so') body.soDocNo = ref;
    }
    if (form.jobType === 'TRANSFER' && form.warehouseId) body.warehouseId = form.warehouseId;
    if (form.jobType === 'LORRY_SERVICE' && form.lorryId) body.lorryId = form.lorryId;
    if (form.requestedDate) body.requestedDate = form.requestedDate;
    if (form.remark.trim()) body.remark = form.remark.trim();

    const ov: Record<string, string | null> = {};
    const map: Array<[keyof typeof form, string]> = [
      ['partyName', 'party_name'], ['contactName', 'contact_name'], ['contactPhone', 'contact_phone'],
      ['address1', 'address1'], ['address2', 'address2'], ['address3', 'address3'], ['address4', 'address4'],
      ['city', 'city'], ['postcode', 'postcode'], ['state', 'state'],
    ];
    for (const [fk, col] of map) {
      const v = String(form[fk] ?? '').trim();
      if (v) ov[col] = v;
    }
    if (Object.keys(ov).length) body.overrides = ov;

    create.mutate(body, {
      onSuccess: () => { notify({ title: 'DP Order created', body: 'It is now on the board as Pending Schedule.' }); onClose(); },
      onError: (err) => notify({ title: 'Create failed', body: err instanceof Error ? err.message : 'Something went wrong.', tone: 'error' }),
    });
  };

  const fieldRow: CSSProperties = { display: 'block', marginBottom: 'var(--space-3)' };
  const inputStyle: CSSProperties = { width: '100%' };
  const row2: CSSProperties = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' };

  const sourceControl =
    src.kind === 'supplier' && !suppliersQ.isError ? 'supplier-picker'
    : src.kind === 'project' && !projectsQ.isError ? 'project-picker'
    : src.kind === 'workshop' && !workshopsQ.isError ? 'workshop-picker'
    : src.kind === 'transfer' && !transfersQ.isError ? 'transfer-picker'
    : 'text';

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.drawer} onClick={(e) => e.stopPropagation()}>
        <div className={styles.drawerHeader}>
          <h2 className={styles.drawerTitle}>New DP Order</h2>
          <button type="button" onClick={onClose} className={styles.codeChip}><X {...ICON} /></button>
        </div>

        <div className={styles.drawerBody}>
          <label style={fieldRow}>
            <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>Job type</div>
            <select className={styles.searchInput} style={inputStyle}
              value={entryKey}
              onChange={(e) => {
                const key = e.target.value;
                const next = DP_ENTRY_MENU.find((x) => x.key === key) ?? DP_ENTRY_MENU[0];
                setEntryKey(key);
                setDocId('');
                setJobDate('');
                setForm((s) => ({
                  ...s,
                  jobType: next.mode === 'create' ? next.jobType : s.jobType,
                  source: '',
                  lorryId: '',
                  warehouseId: '',
                  partyName: '', contactName: '', contactPhone: '',
                  address1: '', address2: '', address3: '', address4: '',
                  city: '', postcode: '', state: '',
                }));
                setPrefilledFor(null);
              }}>
              {DP_ENTRY_MENU.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
            </select>
          </label>

          {isSchedule ? (
            <>
              <div style={{
                margin: 'var(--space-2) 0 var(--space-3)', padding: 'var(--space-2)',
                background: 'rgba(31, 94, 115, 0.08)', borderRadius: '6px',
                fontSize: 'var(--fs-12)', lineHeight: 1.5,
              }}>
                This job already exists — {entry.scheduleType === 'assr' ? 'the service case' : 'the sales order'} is its
                document. Picking a date puts it on the board; the customer and address
                come from the document, and nothing new is created.
              </div>

              <label style={fieldRow}>
                <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>
                  {entry.scheduleType === 'assr' ? 'Service case' : 'Sales order'}{' '}
                  <span style={{ textTransform: 'none', color: 'var(--c-burnt)' }}>— required</span>
                </div>
                {entry.scheduleType === 'assr' ? (
                  assrQ.isError ? (
                    <input className={styles.searchInput} style={inputStyle}
                      placeholder="service case id — the case list could not be loaded"
                      value={docId} onChange={(e) => setDocId(e.target.value)} />
                  ) : (
                    <SearchableSelect
                      value={docId}
                      onChange={setDocId}
                      options={assrOptions}
                      placeholder={assrQ.isLoading ? 'Loading service cases…' : 'Search by ASSR no, customer or SO…'}
                      className={styles.searchInput}
                      ariaLabel="Service case"
                    />
                  )
                ) : soQ.isError ? (
                  <input className={styles.searchInput} style={inputStyle}
                    placeholder="SO No. — the order list could not be loaded"
                    value={docId} onChange={(e) => setDocId(e.target.value)} />
                ) : (
                  <SearchableSelect
                    value={docId}
                    onChange={setDocId}
                    options={soOptions}
                    placeholder={soQ.isLoading ? 'Loading sales orders…' : 'Search by SO no or customer…'}
                    className={styles.searchInput}
                    ariaLabel="Sales order"
                  />
                )}
                {entry.key === 'ASSR_INSPECTION' && (
                  <div style={{ marginTop: 'var(--space-1)', fontSize: 'var(--fs-11)', color: 'var(--c-muted, #767b6e)' }}>
                    An inspection reaches the board only when the case is inspected by our
                    own team — on a supplier-inspected case the date is kept but no fleet
                    job appears, because we do not dispatch for someone else's inspection.
                  </div>
                )}
              </label>

              <label style={fieldRow}>
                <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>
                  Job date <span style={{ textTransform: 'none', color: 'var(--c-burnt)' }}>— required</span>
                </div>
                <DateField fullWidth className={styles.searchInput} style={inputStyle} value={jobDate} onChange={(iso) => setJobDate(iso)}/>
              </label>
            </>
          ) : (
          <>

          <label style={fieldRow}>
            <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>{src.label} <span style={{ textTransform: 'none', color: 'var(--c-muted, #767b6e)' }}>— optional</span></div>
            {sourceControl === 'supplier-picker' ? (
              <SearchableSelect
                value={form.source}
                onChange={(id) => { set('source', id); setPrefilledFor(null); }}
                options={supplierOptions}
                placeholder={suppliersQ.isLoading ? 'Loading suppliers…' : 'Search supplier by name or code…'}
                className={styles.searchInput}
                ariaLabel="Supplier"
              />
            ) : sourceControl === 'project-picker' ? (
              <SearchableSelect
                value={form.source}
                onChange={pickProject}
                options={projectOptions}
                onSearchChange={setProjectTerm}
                searching={projectsQ.searching}
                placeholder={projectsQ.isLoading ? 'Loading projects…' : 'Search project by code, name or venue…'}
                className={styles.searchInput}
                ariaLabel="Project / venue"
              />
            ) : sourceControl === 'workshop-picker' ? (
              <SearchableSelect
                value={form.source}
                onChange={pickWorkshop}
                options={workshopOptions}
                placeholder={workshopsQ.isLoading ? 'Loading workshops…' : 'Search workshop by name or code…'}
                className={styles.searchInput}
                ariaLabel="Workshop"
              />
            ) : sourceControl === 'transfer-picker' ? (
              <SearchableSelect
                value={form.source}
                onChange={pickTransfer}
                options={transferOptions}
                placeholder={transfersQ.isLoading ? 'Loading transfers…' : 'Search by transfer no or warehouse…'}
                className={styles.searchInput}
                ariaLabel="Stock transfer"
              />
            ) : (
              <input className={styles.searchInput} style={inputStyle} placeholder={src.hint}
                value={form.source} onChange={(e) => set('source', e.target.value)} />
            )}
            {sourceControl === 'project-picker' && form.source !== '' && (
              <div style={{ marginTop: 'var(--space-1)', fontSize: 'var(--fs-11)', color: 'var(--c-muted, #767b6e)' }}>
                Venue address + PIC contact auto-fill from the project on create.
              </div>
            )}
          </label>

          {form.jobType === 'LORRY_SERVICE' && (
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>
                Lorry going in <span style={{ textTransform: 'none', color: 'var(--c-burnt)' }}>— required</span>
              </div>
              {lorriesQ.isError ? (
                <input className={styles.searchInput} style={inputStyle}
                  placeholder="lorry id — the fleet list could not be loaded"
                  value={form.lorryId} onChange={(e) => set('lorryId', e.target.value)} />
              ) : (
                <SearchableSelect
                  value={form.lorryId}
                  onChange={(id) => set('lorryId', id)}
                  options={lorryOptions}
                  placeholder={lorriesQ.isLoading ? 'Loading lorries…' : 'Search by plate…'}
                  className={styles.searchInput}
                  ariaLabel="Lorry going in"
                />
              )}
              <div style={{ marginTop: 'var(--space-1)', fontSize: 'var(--fs-11)', color: 'var(--c-muted, #767b6e)' }}>
                Scheduling this job takes that lorry off the road for the day —
                it stops being offered on the board and counts as a repair day.
              </div>
            </label>
          )}

          {form.jobType === 'TRANSFER' && (
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>
                Destination warehouse <span style={{ textTransform: 'none', color: 'var(--c-burnt)' }}>— required</span>
              </div>
              {warehousesQ.isError ? (
                <input className={styles.searchInput} style={inputStyle}
                  placeholder="warehouse id — the warehouse list could not be loaded"
                  value={form.warehouseId} onChange={(e) => set('warehouseId', e.target.value)} />
              ) : (
                <SearchableSelect
                  value={form.warehouseId}
                  onChange={pickWarehouse}
                  options={warehouseOptions}
                  placeholder={warehousesQ.isLoading ? 'Loading warehouses…' : 'Search by code or name…'}
                  className={styles.searchInput}
                  ariaLabel="Destination warehouse"
                />
              )}
              <div style={{ marginTop: 'var(--space-1)', fontSize: 'var(--fs-11)', color: 'var(--c-muted, #767b6e)' }}>
                The warehouse master carries no contact — fill one in below if the
                driver needs someone to call on arrival.
              </div>
            </label>
          )}

          <div className={styles.eyebrow} style={{ margin: 'var(--space-2) 0', color: 'var(--c-burnt)' }}>
            Party — auto-fills from the {src.label.toLowerCase()}; edit any field to override
          </div>
          <label style={fieldRow}>
            <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>{src.kind === 'supplier' ? 'Supplier' : src.kind === 'project' ? 'Venue' : src.kind === 'workshop' ? 'Workshop' : src.kind === 'transfer' ? 'Warehouse' : 'Customer'} name</div>
            <input className={styles.searchInput} style={inputStyle} value={form.partyName} onChange={(e) => set('partyName', e.target.value)} />
          </label>
          <div style={row2}>
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>Contact</div>
              <input className={styles.searchInput} style={inputStyle} value={form.contactName} onChange={(e) => set('contactName', e.target.value)} />
            </label>
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>Phone</div>
              <input className={styles.searchInput} style={inputStyle} value={form.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} />
            </label>
          </div>

          <label style={fieldRow}>
            <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>{ADDRESS_LINE_1_LABEL}</div>
            <input className={styles.searchInput} style={inputStyle} value={form.address1} onChange={(e) => set('address1', e.target.value)} />
          </label>
          <label style={fieldRow}>
            <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>{ADDRESS_LINE_2_LABEL}</div>
            <input className={styles.searchInput} style={inputStyle} value={form.address2} onChange={(e) => set('address2', e.target.value)} />
          </label>
          <div style={row2}>
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>City</div>
              <input className={styles.searchInput} style={inputStyle} value={form.city} onChange={(e) => set('city', e.target.value)} />
            </label>
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>Postcode</div>
              <input className={styles.searchInput} style={inputStyle} value={form.postcode} onChange={(e) => set('postcode', e.target.value)} />
            </label>
          </div>
          <div style={row2}>
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>State</div>
              <input className={styles.searchInput} style={inputStyle} value={form.state} onChange={(e) => set('state', e.target.value)} />
            </label>
            <label style={fieldRow}>
              <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>Requested date</div>
              <DateField
                fullWidth
                className={styles.searchInput}
                style={inputStyle}
                value={form.requestedDate}
                onChange={(iso) => set('requestedDate', iso)}
              />
            </label>
          </div>
          <label style={fieldRow}>
            <div className={styles.eyebrow} style={{ marginBottom: 'var(--space-1)' }}>Remark</div>
            <input className={styles.searchInput} style={inputStyle} value={form.remark} onChange={(e) => set('remark', e.target.value)} />
          </label>
          </>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-3)', padding: 'var(--space-4)' }}>
          <Button variant="ghost" size="md" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="md" onClick={submit}
            disabled={create.isPending || schedule.isPending
              || (isSchedule && (!docId || !jobDate))
              || (!isSchedule && form.jobType === 'LORRY_SERVICE' && !form.lorryId.trim())
              || (!isSchedule && form.jobType === 'TRANSFER' && !form.warehouseId.trim())}>
            {isSchedule
              ? (schedule.isPending ? 'Scheduling…' : 'Schedule job')
              : (create.isPending ? 'Creating…' : 'Create DP Order')}
          </Button>
        </div>
      </div>
    </div>
  );
};
