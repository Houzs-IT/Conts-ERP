import { SoBrandsSection } from './SoBrandsSection';
import { LetterheadsSection, PaymentTermsSection } from '../renovation/RenovationSettings';
import { PackageTemplatesSection } from '../renovation/QuotationTemplates';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useSoInfoLists } from '../projects/renovation/customerPropertyApi';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2, ChevronDown, ChevronRight, GripVertical, MapPin, Lock } from 'lucide-react';
import { isCorePaymentMethodRow } from '@2990s/shared/payment-methods';
import { Button } from '../../components/Button';
import { TabStrip } from '../../components/TabStrip';
import { PageHeader } from '../../components/Layout';
import { useAuth as useHouzsAuth } from '../../auth/AuthContext';
import { useToast } from '../../vendor/scm/components/Toast';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useVenues, type VenueRow } from '../../vendor/scm/lib/venues-queries';
import { DataTable } from '../../components/DataTable';
import {
  useStateWarehouseMappings,
  useUpsertStateWarehouseMapping,
  useDeleteStateWarehouseMapping,
} from '../../vendor/scm/lib/state-warehouse-queries';
import { useWarehouses } from '../../vendor/scm/lib/inventory-queries';
import {
  useDeliveryPlanningRegions,
  useStateDeliveryRegions,
  useSetStateDeliveryRegions,
} from '../../vendor/scm/lib/delivery-planning-regions-queries';
import { SalespersonHandover } from './SalespersonHandover';
import { sortByText } from '../../vendor/scm/lib/sort-options';
import {
  useLocalities, distinctStates,
  useCreateLocality, useUpdateLocality, useDeleteLocality,
  type LocalityRow,
} from '../../vendor/scm/lib/localities-queries';
import {
  useAllSoDropdownOptions,
  useCreateSoDropdownOption,
  useUpdateSoDropdownOption,
  useDeleteSoDropdownOption,
  type SoDropdownCategory,
  type SoDropdownOption,
} from '../../vendor/scm/lib/so-dropdown-options-queries';
import { parseInstallmentMonths } from '../../vendor/scm/components/PaymentsTable';
import styles from './SalesOrderMaintenance.module.css';

const SECTION_TABS = [
  'venues', 'geo', 'brands', 'package-templates', 'payment-terms', 'letterheads', 'dropdowns', 'handover',
] as const;
type SectionTab = (typeof SECTION_TABS)[number];
const DEFAULT_SECTION_TAB: SectionTab = 'venues';
const isSectionTab = (value: string | null): value is SectionTab =>
  SECTION_TABS.some((tab) => tab === value);

export const SalesOrderMaintenance = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const canAttributeOther = useHouzsAuth().can('scm.so.attribute_other');
  const activeTab: SectionTab =
    isSectionTab(requestedTab) && (requestedTab !== 'handover' || canAttributeOther)
      ? requestedTab
      : DEFAULT_SECTION_TAB;
  const selectTab = (tab: SectionTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', tab);
    setSearchParams(nextParams, { replace: true });
  };
  /* The write gate. `scm_config_writer` is the BACKEND's own answer to
     "may you write SCM master data" (services/positionPolicy.userCanWriteScmConfig),
     which scm/lib/houzs-perms.canWriteScmConfig — the gate every write on this
     page actually passes through — delegates to. It is the flat permission key
     `scm.config.write` OR the position policy's canWriteConfig flag.

     This page used to ask `can('scm.config.write')`, the FLAT HALF ONLY, so a
     Procurement / Operation / Logistic Admin / Super Admin position whose ROLE
     lacks the flat key was shown "Read-only view" over a page whose edits the API
     would have accepted — the FE and BE disagreeing by exactly one rule, which is
     the drift salesJdAccess.ts's header warns about.

     The explicit `undefined` check (not `??` on a boolean) is deliberate: it
     distinguishes "an older backend did not send the field" — fall back to the
     flat key, i.e. exactly the old behaviour — from a real `false`. */
  const { can, user } = useHouzsAuth();
  const canEdit = user?.scm_config_writer === undefined
    ? can('scm.config.write')
    : user.scm_config_writer;

  return (
    <div>
      <PageHeader
        eyebrow="Reference data"
        title="Sales order maintenance"
        description="Reference data behind sales orders: venues, warehouses, brands, payment terms, letterheads and dropdowns."
        primaryAction={
          <Link
            to="/scm/sales-orders"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary transition-colors hover:border-primary/40 hover:bg-primary-soft hover:text-primary"
          >
            <ArrowLeft size={14} /> Sales Orders
          </Link>
        }
      />

      <TabStrip<SectionTab>
        value={activeTab}
        onChange={selectTab}
        options={[
          { value: 'venues', label: 'Venues' },
          { value: 'geo', label: 'Geo & warehouses' },
          { value: 'brands', label: 'Brands' },
          { value: 'package-templates', label: 'Package templates' },
          { value: 'payment-terms', label: 'Payment terms' },
          { value: 'letterheads', label: 'Letterheads' },
          { value: 'dropdowns', label: 'Dropdowns' },
          { value: 'handover', label: 'Salesperson handover', show: canAttributeOther },
        ]}
      />

      {!canEdit && (
        <div className="mb-4 rounded-lg border border-primary/30 bg-primary-soft px-4 py-2.5 text-[12.5px] text-ink-secondary">
          <strong className="font-semibold text-primary">Read-only view.</strong> Maintenance changes are admin/coordinator-only.
        </div>
      )}

      <MaintenanceBody canEdit={canEdit} activeTab={activeTab} />
    </div>
  );
};

const LoadError = ({ what, error }: { what: string; error: unknown }) => (
  <div
    role="alert"
    className="rounded-lg border border-err/40 bg-err-bg px-4 py-2.5 text-[12.5px] leading-relaxed text-ink-secondary"
  >
    <strong className="font-semibold text-ink">Couldn&apos;t load {what}.</strong>{' '}
    {error instanceof Error ? error.message : 'Please try again.'}
  </div>
);

const SectionPanel = ({ children }: { children: ReactNode }) => (
  <section className="rounded-lg border border-border bg-surface px-4 py-4">{children}</section>
);

const MaintenanceBody = ({ canEdit, activeTab }: { canEdit: boolean; activeTab: SectionTab }) => {
  const mappings = useStateWarehouseMappings();
  const warehouses = useWarehouses();
  const localities = useLocalities();
  const upsert = useUpsertStateWarehouseMapping();
  const remove = useDeleteStateWarehouseMapping();
  const createLoc = useCreateLocality();
  const updateLoc = useUpdateLocality();
  const deleteLoc = useDeleteLocality();
  const toast = useToast();
  const notify = useNotify();
  const askConfirm = useConfirm();

  const states = useMemo(() => distinctStates(localities.data ?? []), [localities.data]);
  const mappedByState = useMemo(() => {
    const m = new Map<string, { warehouseId: string | null; notes: string | null }>();
    for (const row of mappings.data?.mappings ?? []) {
      m.set(row.state, { warehouseId: row.warehouseId, notes: row.notes });
    }
    return m;
  }, [mappings.data]);

  const [pendingByState, setPendingByState] = useState<Map<string, string | null>>(new Map());
  useEffect(() => {
    if (pendingByState.size === 0) return;
    const next = new Map(pendingByState);
    let changed = false;
    for (const [state, optimistic] of pendingByState) {
      const persisted = mappedByState.get(state)?.warehouseId ?? null;
      if (persisted === optimistic) {
        next.delete(state);
        changed = true;
      }
    }
    if (changed) setPendingByState(next);
  }, [mappedByState, pendingByState]);

  const regionMasters = useDeliveryPlanningRegions();
  const stateRegions = useStateDeliveryRegions();
  const setStateRegions = useSetStateDeliveryRegions();

  const regionCodesByState = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const row of stateRegions.data ?? []) m.set(row.stateKey, row.regionCodes);
    return m;
  }, [stateRegions.data]);

  const [pendingRegionsByState, setPendingRegionsByState] = useState<Map<string, string[]>>(new Map());
  useEffect(() => {
    if (pendingRegionsByState.size === 0) return;
    const next = new Map(pendingRegionsByState);
    let changed = false;
    for (const [state, optimistic] of pendingRegionsByState) {
      const persisted = regionCodesByState.get(state) ?? [];
      const same = persisted.length === optimistic.length
        && [...persisted].sort().join('\0') === [...optimistic].sort().join('\0');
      if (same) { next.delete(state); changed = true; }
    }
    if (changed) setPendingRegionsByState(next);
  }, [regionCodesByState, pendingRegionsByState]);

  const [geoView, setGeoView]                 = useState<'country' | 'state' | 'city' | 'postcode'>('country');
  const [selectedCountry, setSelectedCountry] = useState<string>('');
  const [selectedState,   setSelectedState]   = useState<string>('');
  const [selectedCity,    setSelectedCity]    = useState<string>('');
  const [newState,    setNewState]    = useState('');
  const [newStateCode, setNewStateCode] = useState('');
  const [newCity,     setNewCity]     = useState('');
  const [newPostcode, setNewPostcode] = useState('');
  const [newCountry, setNewCountry] = useState('');

  const localityGroups = useMemo(() => {
    const rows = localities.data ?? [];
    const byCountry = new Map<string, {
      country: string;
      states: Set<string>;
      cities: Set<string>;
      postcodeCount: number;
    }>();
    const byCountryState = new Map<string, {
      country: string;
      state: string;
      stateCode: string;
      cities: Set<string>;
      postcodeCount: number;
    }>();
    for (const r of rows) {
      const c = r.country || 'Malaysia';
      const cKey = c;
      const csKey = `${c}|${r.state}`;
      if (!byCountry.has(cKey)) {
        byCountry.set(cKey, { country: c, states: new Set(), cities: new Set(), postcodeCount: 0 });
      }
      const cAgg = byCountry.get(cKey)!;
      cAgg.states.add(r.state);
      cAgg.cities.add(`${r.state}|${r.city}`);
      cAgg.postcodeCount += 1;
      if (!byCountryState.has(csKey)) {
        byCountryState.set(csKey, { country: c, state: r.state, stateCode: r.stateCode, cities: new Set(), postcodeCount: 0 });
      }
      const csAgg = byCountryState.get(csKey)!;
      csAgg.cities.add(r.city);
      csAgg.postcodeCount += 1;
    }
    return {
      countries: Array.from(byCountry.values()).sort((a, b) => (a.country ?? '').localeCompare(b.country ?? '')),
      statesByCountry: byCountryState,
    };
  }, [localities.data]);

  const stateLocalities: LocalityRow[] = useMemo(() => {
    if (!selectedCountry || !selectedState) return [];
    return (localities.data ?? [])
      .filter((r) => (r.country || 'Malaysia') === selectedCountry && r.state === selectedState);
  }, [localities.data, selectedCountry, selectedState]);

  const citiesInState = useMemo(() => {
    const byCity = new Map<string, {
      city: string;
      postcodeCount: number;
      warehouseId: string | null;
      mixed: boolean;
    }>();
    for (const r of stateLocalities) {
      const wh = r.warehouseId ?? null;
      const ex = byCity.get(r.city);
      if (!ex) {
        byCity.set(r.city, { city: r.city, postcodeCount: 1, warehouseId: wh, mixed: false });
        continue;
      }
      ex.postcodeCount += 1;
      if (ex.warehouseId !== wh) {
        ex.mixed = true;
        ex.warehouseId = null;
      }
    }
    return Array.from(byCity.values()).sort((a, b) => (a.city ?? '').localeCompare(b.city ?? ''));
  }, [stateLocalities]);

  const postcodeRows: LocalityRow[] = useMemo(() => {
    if (!selectedCity) return [];
    return stateLocalities
      .filter((r) => r.city === selectedCity)
      .sort((a, b) => (a.postcode ?? '').localeCompare(b.postcode ?? ''));
  }, [stateLocalities, selectedCity]);

  const addLocality = () => {
    const lockedCountry   = geoView !== 'country' && selectedCountry ? selectedCountry : '';
    const lockedState     = (geoView === 'city' || geoView === 'postcode') && selectedState ? selectedState : '';
    const lockedCity      = geoView === 'postcode' && selectedCity ? selectedCity : '';
    const lockedStateCode = lockedState
      ? (localityGroups.statesByCountry.get(`${lockedCountry}|${lockedState}`)?.stateCode ?? '')
      : '';
    const payload = {
      state:     (lockedState || newState).trim(),
      stateCode: (lockedStateCode || newStateCode).trim().toUpperCase(),
      city:      (lockedCity || newCity).trim(),
      postcode:  newPostcode.trim(),
      country:   (lockedCountry || newCountry).trim() || 'Malaysia',
    };
    if (!payload.state || !payload.stateCode || !payload.city || !payload.postcode) {
      notify({ title: 'State, State Code, City and Postcode are all required.', tone: 'error' });
      return;
    }
    createLoc.mutate(payload, {
      onSuccess: () => {
        setNewState(''); setNewStateCode(''); setNewCity(''); setNewPostcode('');
        if (!lockedCountry) setNewCountry('Malaysia');
      },
      onError: (err) => notify({ title: 'Add failed', body: String((err as Error).message ?? err), tone: 'error' }),
    });
  };

  const setCityWarehouse = async (state: string, city: string, warehouseId: string | null) => {
    const rows = stateLocalities.filter((r) => r.city === city && r.id);
    if (rows.length === 0) return;
    try {
      await Promise.all(rows.map((r) =>
        updateLoc.mutateAsync({
          id: r.id!,
          warehouseId: warehouseId ?? '',
        }),
      ));
    } catch (err) {
      notify({ title: 'Save failed partway', body: `${String((err as Error).message ?? err)}`, tone: 'error' });
    }
  };

  const moveStateToCountry = async (state: string, fromCountry: string, toCountry: string) => {
    const trimmed = toCountry.trim();
    if (!trimmed || trimmed === fromCountry) return;
    const rows = (localities.data ?? []).filter(
      (r) => (r.country || 'Malaysia') === fromCountry && r.state === state && r.id,
    );
    if (rows.length === 0) return;
    if (!(await askConfirm({
      title: `Move all ${rows.length} localities under ${state} from "${fromCountry}" to "${trimmed}"?`,
      confirmLabel: 'Move',
    }))) return;
    try {
      await Promise.all(rows.map((r) =>
        updateLoc.mutateAsync({ id: r.id!, country: trimmed }),
      ));
    } catch (err) {
      notify({ title: 'Move failed partway', body: `${String((err as Error).message ?? err)}`, tone: 'error' });
    }
  };

  const goToCountry      = () => { setGeoView('country'); setSelectedCountry(''); setSelectedState(''); setSelectedCity(''); };
  const goToState        = () => { setGeoView('state');   setSelectedState(''); setSelectedCity(''); };
  const goToCity         = () => { setGeoView('city');    setSelectedCity(''); };
  const drillIntoCountry = (c: string) => { setSelectedCountry(c); setGeoView('state');    setSelectedState(''); setSelectedCity(''); };
  const drillIntoState   = (s: string) => { setSelectedState(s);   setGeoView('city');     setSelectedCity(''); };
  const drillIntoCity    = (c: string) => { setSelectedCity(c);    setGeoView('postcode'); };

  return (
    <div className="space-y-4">
      {activeTab === 'venues' && (
        <SectionPanel>
          <VenuesSection canEdit={canEdit} />
        </SectionPanel>
      )}

      {activeTab === 'geo' && (
      <SectionPanel>

      <div className={styles.banner}>
        Warehouses are maintained in{' '}
        <Link to="/scm/warehouses" className="font-semibold text-primary underline underline-offset-2">
          Inventory → Warehouses
        </Link>
        . The Warehouse column below only picks from that list; add, rename or
        deactivate a warehouse there.
      </div>

      {localities.isError  && <LoadError what="the geo list"        error={localities.error} />}
      {warehouses.isError  && <LoadError what="the warehouse list"  error={warehouses.error} />}
      {regionMasters.isError && <LoadError what="the delivery regions" error={regionMasters.error} />}
      {stateRegions.isError && <LoadError what="the per-state delivery regions" error={stateRegions.error} />}
      {mappings.isError    && <LoadError what="the state → warehouse mapping" error={mappings.error} />}
      <div className={styles.banner}>
        <strong>
          {geoView === 'country'  && 'Countries.'}
          {geoView === 'state'    && `States in ${selectedCountry}.`}
          {geoView === 'city'     && `Cities in ${selectedState}, ${selectedCountry}.`}
          {geoView === 'postcode' && `Postcodes in ${selectedCity}, ${selectedState}.`}
        </strong>{' '}
        {geoView === 'country'  && 'Double-click a country to drill into its states + warehouse mapping.'}
        {geoView === 'state'    && 'Assign a warehouse + notes per state. Double-click a state to drill into its cities.'}
        {geoView === 'city'     && 'Double-click a city to drill into its postcodes.'}
        {geoView === 'postcode' && 'Leaf level — edit / delete + add new postcodes here.'}
      </div>

      {geoView !== 'country' && (
        <div className={styles.filterBar}>
          <button type="button" className={styles.editBtn} onClick={goToCountry}>
            ← All countries
          </button>
          {(geoView === 'city' || geoView === 'postcode') && (
            <button type="button" className={styles.editBtn} onClick={goToState}
              style={{ marginLeft: 'var(--space-2)' }}>
              ← {selectedCountry} (states)
            </button>
          )}
          {geoView === 'postcode' && (
            <button type="button" className={styles.editBtn} onClick={goToCity}
              style={{ marginLeft: 'var(--space-2)' }}>
              ← {selectedState} (cities)
            </button>
          )}
          <span className={styles.muted} style={{ marginLeft: 'var(--space-3)' }}>
            {geoView === 'state'    && selectedCountry}
            {geoView === 'city'     && `${selectedCountry} / ${selectedState}`}
            {geoView === 'postcode' && `${selectedCountry} / ${selectedState} / ${selectedCity}`}
          </span>
        </div>
      )}

      {geoView === 'country' && (
        <div className={styles.geoTable}>
          {localities.isLoading ? (
            <div className={styles.empty}>Loading…</div>
          ) : localityGroups.countries.length === 0 ? (
            <div className={styles.empty}>No localities yet — add a country below.</div>
          ) : (
            <DataTable<(typeof localityGroups.countries)[number]>
              tableId="so-maint-countries"
              exportName="countries"
              exportXlsx
              columns={[
                { key: 'country', label: 'Country', getValue: (c) => c.country, render: (c) => <strong title="Double-click to drill into states">{c.country}</strong> },
                { key: 'states', label: 'States', align: 'right', width: '110px', getValue: (c) => c.states.size, render: (c) => c.states.size },
                { key: 'cities', label: 'Cities', align: 'right', width: '110px', getValue: (c) => c.cities.size, render: (c) => c.cities.size },
                { key: 'postcodes', label: 'Postcodes', align: 'right', width: '130px', getValue: (c) => c.postcodeCount, render: (c) => c.postcodeCount },
              ]}
              rows={localityGroups.countries}
              getRowKey={(c) => c.country}
              onRowDoubleClick={(c) => drillIntoCountry(c.country)}
            />
          )}
        </div>
      )}

      {geoView === 'country' && canEdit && (
        <div className={styles.addRowCard}>
          <div className={styles.addRowEyebrow}>Add a country</div>
          <div className={styles.addRowGrid}
            style={{ gridTemplateColumns: '1fr auto' }}>
            <input className={styles.input} placeholder="Country (Singapore)"
              value={newCountry} onChange={(e) => setNewCountry(e.target.value)} />
            <Button
              variant="primary"
              disabled={createLoc.isPending}
              onClick={async () => {
                const country = newCountry.trim();
                if (!country) { notify({ title: 'Country name is required.', tone: 'error' }); return; }
                try {
                  await createLoc.mutateAsync({
                    state: '—', stateCode: '—', city: '—', postcode: '—',
                    country,
                  });
                  setNewCountry('');
                  toast.success(`Added ${country}. Drill in to add states.`);
                } catch (err) {
                  toast.error(`Add failed: ${err instanceof Error ? err.message : 'Something went wrong.'}`);
                }
              }}
            >
              <Plus size={14} strokeWidth={1.75} /> Add
            </Button>
          </div>
        </div>
      )}

      {geoView === 'state' && (
        <div className={styles.geoTable}>
          {(() => {
            const statesInCountry = Array.from(localityGroups.statesByCountry.values())
              .filter((s) => s.country === selectedCountry)
              .sort((a, b) => (a.state ?? '').localeCompare(b.state ?? ''));
            if (statesInCountry.length === 0) {
              return <div className={styles.empty}>No states under {selectedCountry} — add one below.</div>;
            }
            return (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>State</th>
                    <th style={{ width: 80 }}>Code</th>
                    <th style={{ width: 140 }}>Country</th>
                    <th style={{ width: 180 }}>Region</th>
                    <th>Warehouse</th>
                    <th>Notes</th>
                    <th style={{ width: 80, textAlign: 'right' }}>Cities</th>
                    <th style={{ width: 90, textAlign: 'right' }}>Postcodes</th>
                    {canEdit && <th aria-label="actions" style={{ width: 70 }} />}
                  </tr>
                </thead>
                <tbody>
                  {statesInCountry.map((s) => {
                    const current = mappedByState.get(s.state);
                    const displayWarehouseId = pendingByState.has(s.state)
                      ? pendingByState.get(s.state) ?? ''
                      : current?.warehouseId ?? '';
                    return (
                      <tr
                        key={s.state}
                        onDoubleClick={() => drillIntoState(s.state)}
                        title="Double-click to drill into cities"
                      >
                        <td style={{ cursor: 'pointer' }}><strong>{s.state}</strong></td>
                        <td style={{ cursor: 'pointer' }}>
                          <code className={styles.code}>{s.stateCode}</code>
                        </td>
                        <td onDoubleClick={(e) => e.stopPropagation()}>
                          {canEdit ? (
                            <input
                              className={styles.input}
                              defaultValue={s.country}
                              disabled={updateLoc.isPending}
                              onBlur={(e) => moveStateToCountry(s.state, s.country, e.target.value)}
                              aria-label={`Country for ${s.state}`}
                            />
                          ) : s.country}
                        </td>
                        <td onDoubleClick={(e) => e.stopPropagation()}>
                          {(() => {
                            const displayRegionCodes = pendingRegionsByState.has(s.state)
                              ? pendingRegionsByState.get(s.state) ?? []
                              : regionCodesByState.get(s.state) ?? [];
                            const activeRegions = sortByText(
                              (regionMasters.data ?? []).filter((r) => r.active),
                            );
                            return (
                              <select
                                multiple
                                className={styles.input}
                                style={{ minHeight: 68 }}
                                value={displayRegionCodes}
                                disabled={!canEdit}
                                aria-label={`Delivery region(s) for ${s.state}`}
                                onChange={(e) => {
                                  const regionCodes = Array.from(e.target.selectedOptions, (o) => o.value);
                                  const prev = regionCodesByState.get(s.state) ?? [];
                                  setPendingRegionsByState((m) => {
                                    const next = new Map(m);
                                    next.set(s.state, regionCodes);
                                    return next;
                                  });
                                  setStateRegions.mutate(
                                    { stateKey: s.state, regionCodes, country: s.country },
                                    {
                                      onSuccess: () => toast.success(
                                        `${s.state} → ${regionCodes.length ? regionCodes.join(', ') : 'no region'}`,
                                      ),
                                      onError: (err) => {
                                        setPendingRegionsByState((m) => {
                                          const next = new Map(m);
                                          next.set(s.state, prev);
                                          return next;
                                        });
                                        toast.error(`Region save failed: ${err instanceof Error ? err.message : 'Something went wrong.'}`);
                                      },
                                    },
                                  );
                                }}
                              >
                                {activeRegions.map((r) => (
                                  <option key={r.code} value={r.code}>{r.code} · {r.name}</option>
                                ))}
                              </select>
                            );
                          })()}
                        </td>
                        <td onDoubleClick={(e) => e.stopPropagation()}>
                          <select
                            className={styles.input}
                            value={displayWarehouseId}
                            disabled={!canEdit}
                            onChange={(e) => {
                              const warehouseId = e.target.value || null;
                              setPendingByState((m) => {
                                const next = new Map(m);
                                next.set(s.state, warehouseId);
                                return next;
                              });
                              const wh = (warehouses.data ?? []).find((w) => w.id === warehouseId);
                              const wlabel = wh ? wh.code : 'Unassigned';
                              upsert.mutate(
                                { state: s.state, warehouseId, notes: current?.notes ?? null },
                                {
                                  onSuccess: () => toast.success(`${s.state} → ${wlabel}`),
                                  onError: (err) => {
                                    setPendingByState((m) => {
                                      const next = new Map(m);
                                      next.delete(s.state);
                                      return next;
                                    });
                                    toast.error(`Save failed: ${err instanceof Error ? err.message : 'Something went wrong.'}`);
                                  },
                                },
                              );
                            }}
                          >
                            <option value="">— Unassigned —</option>
                            {sortByText((warehouses.data ?? []).filter((w) => w.is_active)).map((w) => (
                              <option key={w.id} value={w.id}>{w.code}</option>
                            ))}
                          </select>
                        </td>
                        <td onDoubleClick={(e) => e.stopPropagation()}>
                          <input
                            className={styles.input}
                            defaultValue={current?.notes ?? ''}
                            key={`${s.state}-${current?.notes ?? ''}`}
                            disabled={!canEdit}
                            placeholder="Optional"
                            onBlur={(e) => {
                              const notes = e.target.value.trim() || null;
                              if ((current?.notes ?? null) === notes) return;
                              upsert.mutate(
                                { state: s.state, warehouseId: current?.warehouseId ?? null, notes },
                                {
                                  onSuccess: () => toast.success(`Notes saved for ${s.state}`),
                                  onError: (err) => toast.error(`Notes save failed: ${err instanceof Error ? err.message : 'Something went wrong.'}`),
                                },
                              );
                            }}
                          />
                        </td>
                        <td style={{ textAlign: 'right', cursor: 'pointer' }}>{s.cities.size}</td>
                        <td style={{ textAlign: 'right', cursor: 'pointer' }}>{s.postcodeCount}</td>
                        {canEdit && (
                          <td onDoubleClick={(e) => e.stopPropagation()}>
                            {current && (
                              <button
                                type="button"
                                className={styles.editBtn}
                                disabled={remove.isPending}
                                onClick={() => remove.mutate(
                                  { state: s.state },
                                  {
                                    onSuccess: () => {
                                      toast.success(`Cleared mapping for ${s.state}`);
                                      setPendingByState((m) => {
                                        const next = new Map(m);
                                        next.delete(s.state);
                                        return next;
                                      });
                                    },
                                    onError: (err) => toast.error(`Clear failed: ${err instanceof Error ? err.message : 'Something went wrong.'}`),
                                  },
                                )}
                                aria-label={`Clear warehouse for ${s.state}`}
                              >
                                Clear
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })()}
        </div>
      )}

      {geoView === 'state' && canEdit && (
        <div className={styles.addRowCard}>
          <div className={styles.addRowEyebrow}>Add a state in {selectedCountry} — pick its default warehouse</div>
          <div className={styles.addRowGrid}
            style={{ gridTemplateColumns: '1fr 100px 1fr auto' }}>
            <input className={styles.input} placeholder="State (Selangor)"
              value={newState} onChange={(e) => setNewState(e.target.value)} />
            <input className={styles.input} placeholder="Code (SGR)" maxLength={5}
              value={newStateCode} onChange={(e) => setNewStateCode(e.target.value)} />
            <select
              className={styles.input}
              value={newCountry }
              onChange={(e) => setNewCountry(e.target.value)}
              aria-label="Default warehouse for this state"
            >
              <option value="">— Default warehouse (optional) —</option>
              {sortByText((warehouses.data ?? []).filter((w) => w.is_active)).map((w) => (
                <option key={w.id} value={w.id}>{w.code}</option>
              ))}
            </select>
            <Button
              variant="primary"
              disabled={createLoc.isPending || upsert.isPending}
              onClick={async () => {
                const state = newState.trim();
                const stateCode = newStateCode.trim().toUpperCase();
                const whId = newCountry.trim();
                if (!state || !stateCode) {
                  notify({ title: 'State name and code are required.', tone: 'error' });
                  return;
                }
                try {
                  await createLoc.mutateAsync({
                    state, stateCode, city: '—', postcode: '—',
                    country: selectedCountry || 'Malaysia',
                  });
                  if (whId) {
                    await new Promise<void>((resolve, reject) => {
                      upsert.mutate(
                        { state, warehouseId: whId, notes: null },
                        { onSuccess: () => resolve(), onError: reject },
                      );
                    });
                  }
                  setNewState(''); setNewStateCode(''); setNewCountry('');
                  toast.success(`Added ${state}${whId ? ' with default warehouse' : ''}`);
                } catch (err) {
                  toast.error(`Add failed: ${err instanceof Error ? err.message : 'Something went wrong.'}`);
                }
              }}
            >
              <Plus size={14} strokeWidth={1.75} /> Add
            </Button>
          </div>
        </div>
      )}

      {geoView === 'city' && (
        <div className={styles.geoTable}>
          {citiesInState.length === 0 ? (
            <div className={styles.empty}>No cities in {selectedState} yet — add one below.</div>
          ) : (() => {
            const stateMappingId = mappedByState.get(selectedState)?.warehouseId ?? null;
            const stateWh = (warehouses.data ?? []).find((w) => w.id === stateMappingId);
            const stateWhLabel = stateWh ? `${stateWh.code} · ${stateWh.name}` : '— state default unset —';
            return (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>City</th>
                    <th>Warehouse (override · blank = follow state)</th>
                    <th style={{ width: 130, textAlign: 'right' }}>Postcodes</th>
                  </tr>
                </thead>
                <tbody>
                  {citiesInState.map((c) => {
                    const followingState = c.warehouseId === null && !c.mixed;
                    return (
                      <tr
                        key={c.city}
                        onDoubleClick={() => drillIntoCity(c.city)}
                        title="Double-click an empty cell to drill into postcodes"
                      >
                        <td style={{ cursor: 'pointer' }}><strong>{c.city}</strong></td>
                        <td onDoubleClick={(e) => e.stopPropagation()}>
                          {canEdit ? (
                            <>
                              <select
                                className={styles.input}
                                value={c.mixed ? '__mixed__' : (c.warehouseId ?? '')}
                                disabled={updateLoc.isPending}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  if (v === '__mixed__') return;
                                  setCityWarehouse(selectedState, c.city, v || null);
                                }}
                              >
                                {c.mixed && <option value="__mixed__">(mixed)</option>}
                                <option value="">{stateWhLabel}</option>
                                {sortByText((warehouses.data ?? []).filter((w) => w.is_active)).map((w) => (
                                  <option key={w.id} value={w.id}>{w.code}</option>
                                ))}
                              </select>
                            </>
                          ) : (
                            c.mixed ? '(mixed)' : (
                              c.warehouseId
                                ? ((warehouses.data ?? []).find((w) => w.id === c.warehouseId)?.code ?? c.warehouseId)
                                : `(follows state: ${stateWhLabel})`
                            )
                          )}
                        </td>
                        <td style={{ textAlign: 'right', cursor: 'pointer' }}>{c.postcodeCount}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })()}
        </div>
      )}

      {geoView === 'city' && canEdit && (
        <div className={styles.addRowCard}>
          <div className={styles.addRowEyebrow}>Add a city in {selectedState}, {selectedCountry} (seeds first postcode)</div>
          <div className={styles.addRowGrid}
            style={{ gridTemplateColumns: '1fr 130px auto' }}>
            <input className={styles.input} placeholder="City (Subang Jaya)"
              value={newCity} onChange={(e) => setNewCity(e.target.value)} />
            <input className={styles.input} placeholder="Postcode (47600)" maxLength={10}
              value={newPostcode} onChange={(e) => setNewPostcode(e.target.value)} />
            <Button variant="primary" onClick={addLocality} disabled={createLoc.isPending}>
              <Plus size={14} strokeWidth={1.75} /> Add
            </Button>
          </div>
        </div>
      )}

      {geoView === 'postcode' && (
        <div className={styles.geoTable}>
          {postcodeRows.length === 0 ? (
            <div className={styles.empty}>No postcodes in {selectedCity} yet — add one below.</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Postcode</th>
                  {canEdit && <th aria-label="actions" style={{ width: 70 }} />}
                </tr>
              </thead>
              <tbody>
                {postcodeRows.map((r) => (
                  <tr key={r.id ?? `${r.state}-${r.city}-${r.postcode}`}>
                    <td><code className={styles.code}>{r.postcode}</code></td>
                    {canEdit && (
                      <td>
                        {r.id && (
                          <button
                            type="button"
                            className={styles.editBtn}
                            disabled={deleteLoc.isPending}
                            onClick={async () => {
                              if (await askConfirm({
                                title: `Delete ${selectedCity} / ${r.postcode}?`,
                                confirmLabel: 'Delete',
                                danger: true,
                              })) {
                                deleteLoc.mutate(r.id!);
                              }
                            }}
                            aria-label="Delete postcode"
                          >
                            <Trash2 size={14} strokeWidth={1.75} />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {geoView === 'postcode' && canEdit && (
        <div className={styles.addRowCard}>
          <div className={styles.addRowEyebrow}>
            Add a postcode in {selectedCity}, {selectedState}, {selectedCountry}
          </div>
          <div className={styles.addRowGrid} style={{ gridTemplateColumns: '180px auto' }}>
            <input className={styles.input} placeholder="Postcode (47301)" maxLength={10}
              value={newPostcode} onChange={(e) => setNewPostcode(e.target.value)} />
            <Button variant="primary" onClick={addLocality} disabled={createLoc.isPending}>
              <Plus size={14} strokeWidth={1.75} /> Add
            </Button>
          </div>
        </div>
      )}

      </SectionPanel>
      )}

      {activeTab === 'brands' && <SectionPanel><SoBrandsSection /></SectionPanel>}
      {activeTab === 'package-templates' && <SectionPanel><PackageTemplatesSection /></SectionPanel>}
      {activeTab === 'payment-terms' && <SectionPanel><PaymentTermsSection /></SectionPanel>}
      {activeTab === 'letterheads' && <SectionPanel><LetterheadsSection /></SectionPanel>}
      {activeTab === 'dropdowns' && <SectionPanel><DropdownsSection canEdit={canEdit} /></SectionPanel>}

      {activeTab === 'handover' && <SectionPanel><SalespersonHandover /></SectionPanel>}
    </div>
  );
};

const DROPDOWN_CARDS: Array<{ category: SoDropdownCategory; title: string; help: string }> = [
  {
    category: 'customer_type',
    title:    'Customer Type',
    help:     'Shown in the Customer card of SO Detail + New SO (NEW / EXISTING).',
  },
  {
    category: 'building_type',
    title:    'Building Type',
    help:     'Shown in the Order Info card. Condo / Landed / Apartment etc.',
  },
  {
    category: 'relationship',
    title:    'Relationship',
    help:     'Shown in the Emergency Contact card on New SO.',
  },
  {
    category: 'payment_method',
    title:    'Payment Method',
    help: 'One list for everything — the POS handover cards and the Payments ' +
          'cascade on New SO / SO Detail both read these four rows. Rename a ' +
          'label or reorder anytime and every screen follows. The four are ' +
          'wired to order logic, so they can\'t be removed, turned off, or ' +
          'added to; the Value column is the fixed key each app maps on.',
  },
  {
    category: 'payment_merchant',
    title:    'Payment Merchant (Bank)',
    help:     'Shown under Method=Merchant and Method=Installment in the ' +
              'Payments table. The bank the card was charged on (MBB / CIMB / ' +
              'Public / HLB / RHB / Bank Islam / BSN / Alliance / AmBank). For ' +
              'installment it also drives the EPP fee.',
  },
  {
    category: 'online_type',
    title:    'Online Sub-type',
    help:     'Shown under Method=Online in the Payments table. Bank Transfer / ' +
              'TNG / Cheque / DuitNow.',
  },
  {
    category: 'installment_plan',
    title:    'Installment Plan',
    help:     'Shown alongside the bank when Method=Merchant or ' +
              'Method=Installment. One-off (no installment) / 3 / 6 / 12 / 24 / ' +
              '36 months. Stored as the term in months on the payment row.',
  },
];

const RENO_HIDDEN_DROPDOWNS: ReadonlySet<SoDropdownCategory> = new Set<SoDropdownCategory>(['customer_type', 'building_type', 'relationship']);

const DropdownsSection = ({ canEdit }: { canEdit: boolean }) => {
  const all = useAllSoDropdownOptions();
  const reno = useSoInfoLists().data?.renovationMode === true;
  const cards = reno ? DROPDOWN_CARDS.filter((c) => !RENO_HIDDEN_DROPDOWNS.has(c.category)) : DROPDOWN_CARDS;

  return (
    <>
      <div className={styles.banner}>
        {reno ? (
          <>
            <strong>Dropdowns.</strong> The payment lists used on New SO and Edit SO. Property
            types and layouts are in Project Maintenance. Toggle <em>Active</em> off to hide a
            value from new SOs while keeping existing rows that reference it valid.
          </>
        ) : (
          <>
            <strong>Dropdowns.</strong> Edit the values commander sees in the
            Customer Type / Building Type / Relationship / Payment Method
            selects on New SO and Edit SO. Used to be hardcoded in code — now
            editable here. Toggle <em>Active</em> off to hide a value from new
            SOs while keeping existing rows that reference it valid.
          </>
        )}
      </div>

      {all.isError ? (
        <LoadError what="the dropdown options" error={all.error} />
      ) : all.isLoading ? (
        <div className={styles.tableCard}>
          <div className={styles.empty}>Loading dropdowns…</div>
        </div>
      ) : (
        cards.map((card) => (
          <DropdownCategoryCard
            key={card.category}
            category={card.category}
            title={card.title}
            help={card.help}
            rows={all.data?.[card.category] ?? []}
            canEdit={canEdit}
          />
        ))
      )}
    </>
  );
};

const DropdownCategoryCard = ({
  category, title, help, rows, canEdit,
}: {
  category: SoDropdownCategory;
  title:    string;
  help:     string;
  rows:     SoDropdownOption[];
  canEdit:  boolean;
}) => {
  const [expanded, setExpanded] = useState(false);
  const notify = useNotify();
  const askConfirm = useConfirm();

  const createOpt = useCreateSoDropdownOption();
  const updateOpt = useUpdateSoDropdownOption();
  const deleteOpt = useDeleteSoDropdownOption();

  const [newValue, setNewValue]    = useState('');
  const [newLabel, setNewLabel]    = useState('');

  const [edits, setEdits] = useState<Record<string, Partial<{ value: string; label: string; sortOrder: number }>>>({});

  const commitRow = (row: SoDropdownOption) => {
    const buf = edits[row.id];
    if (!buf) return;
    const patch: Parameters<typeof updateOpt.mutate>[0] = { id: row.id };
    if (buf.value     !== undefined && buf.value     !== row.value)     patch.value     = buf.value;
    if (buf.label     !== undefined && buf.label     !== row.label)     patch.label     = buf.label;
    if (buf.sortOrder !== undefined && buf.sortOrder !== row.sortOrder) patch.sortOrder = buf.sortOrder;
    if (Object.keys(patch).length === 1) {
      setEdits((e) => { const next = { ...e }; delete next[row.id]; return next; });
      return;
    }
    updateOpt.mutate(patch, {
      onSuccess: () => {
        setEdits((e) => { const next = { ...e }; delete next[row.id]; return next; });
      },
      onError: (err) => notify({ title: 'Update failed', body: `${(err as Error).message ?? err}`, tone: 'error' }),
    });
  };

  const toggleActive = (row: SoDropdownOption) => {
    updateOpt.mutate(
      { id: row.id, active: !row.active },
      { onError: (err) => notify({ title: 'Update failed', body: `${(err as Error).message ?? err}`, tone: 'error' }) },
    );
  };

  const removeRow = async (row: SoDropdownOption) => {
    if (!(await askConfirm({
      title: `Delete "${row.label}" from ${title}?`,
      body: `Historical SOs that reference "${row.value}" stay valid; this just removes the option from new dropdowns.`,
      confirmLabel: 'Delete',
      danger: true,
    }))) return;
    deleteOpt.mutate(row.id, {
      onError: (err) => notify({ title: 'Delete failed', body: `${(err as Error).message ?? err}`, tone: 'error' }),
    });
  };

  const [pendingRowOrder, setPendingRowOrder] = useState<string[] | null>(null);
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);
  const [dropTargetRowId, setDropTargetRowId] = useState<string | null>(null);
  const orderedRows = pendingRowOrder
    ? pendingRowOrder.flatMap((rowId) => rows.filter((row) => row.id === rowId))
    : rows;
  const isReordering = pendingRowOrder !== null;

  const moveRow = async (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= orderedRows.length) return;
    const reorderedRows = orderedRows.slice();
    reorderedRows.splice(toIndex, 0, ...reorderedRows.splice(fromIndex, 1));
    setPendingRowOrder(reorderedRows.map((row) => row.id));
    const sortOrderChanges = reorderedRows.flatMap((row, index) =>
      row.sortOrder === index + 1 ? [] : [{ id: row.id, sortOrder: index + 1 }],
    );
    try {
      await Promise.all(sortOrderChanges.map((change) => updateOpt.mutateAsync(change)));
    } catch (err) {
      void notify({ title: 'Reorder failed', body: err instanceof Error ? err.message : String(err), tone: 'error' });
    } finally {
      setPendingRowOrder(null);
    }
  };

  const handleRowDrop = (targetRowId: string) => {
    const fromIndex = orderedRows.findIndex((row) => row.id === draggingRowId);
    const toIndex = orderedRows.findIndex((row) => row.id === targetRowId);
    setDraggingRowId(null);
    setDropTargetRowId(null);
    if (fromIndex >= 0 && toIndex >= 0) void moveRow(fromIndex, toIndex);
  };

  const findInsertIndex = (value: string, label: string): number | null => {
    let insertIndex = -1;
    if (category === 'installment_plan') {
      const newPlanMonths = parseInstallmentMonths(value);
      if (newPlanMonths === null) return null;
      insertIndex = rows.findIndex((row) => (parseInstallmentMonths(row.value) ?? 0) > newPlanMonths);
    } else if (category === 'payment_merchant') {
      insertIndex = rows.findIndex((row) => row.label.localeCompare(label, undefined, { sensitivity: 'base' }) > 0);
    }
    return insertIndex === -1 ? null : insertIndex;
  };

  const addRow = async () => {
    const value = newValue.trim();
    const label = newLabel.trim();
    if (!value || !label) {
      void notify({ title: 'Both Value and Label are required.', tone: 'error' });
      return;
    }
    const maxSort = rows.reduce((m, r) => Math.max(m, r.sortOrder), 0);
    const insertIndex = findInsertIndex(value, label);
    const sortOrder = insertIndex === null ? maxSort + 1 : insertIndex + 1;
    const shiftedRows = insertIndex === null ? [] : rows.flatMap((row, index) =>
      index < insertIndex || row.sortOrder === index + 2 ? [] : [{ id: row.id, sortOrder: index + 2 }],
    );
    try {
      await Promise.all(shiftedRows.map((change) => updateOpt.mutateAsync(change)));
      await createOpt.mutateAsync({ category, value, label, sortOrder });
      setNewValue('');
      setNewLabel('');
    } catch (err) {
      void notify({ title: 'Add failed', body: err instanceof Error ? err.message : String(err), tone: 'error' });
    }
  };

  return (
    <div className={styles.tableCard}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 border-b border-border-subtle bg-surface-2 px-4 py-3 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-secondary"
      >
        {expanded
          ? <ChevronDown  size={14} strokeWidth={1.75} />
          : <ChevronRight size={14} strokeWidth={1.75} />}
        <span>{title}</span>
        <span className="text-[11px] font-normal normal-case tracking-normal text-ink-muted">
          · {rows.length} {rows.length === 1 ? 'option' : 'options'}
        </span>
      </button>

      {expanded && (
        <>
          <div className="border-b border-border-subtle bg-surface-2 px-4 py-2 text-[11.5px] leading-relaxed text-ink-muted">
            {help}
          </div>

          {rows.length === 0 ? (
            <div className={styles.empty}>No options yet — add one below.</div>
          ) : (
            <div className={styles.tableScroll}>
            <table className={`${styles.table} ${styles.optionsTable}`}>
              <thead>
                <tr>
                  {canEdit && <th className={styles.handleCell} aria-label="Drag to reorder" />}
                  <th style={{ width: '30%' }}>Value</th>
                  <th style={{ width: '50%' }}>Label</th>
                  <th style={{ width: 80 }}>Active</th>
                  {canEdit && <th className={styles.actionsCell} aria-label="actions" />}
                </tr>
              </thead>
              <tbody>
                {orderedRows.map((row, rowIndex) => {
                  const lockedRow = isCorePaymentMethodRow(category, row.value);
                  const lockHint =
                    'Core payment method — wired to order logic. Rename or reorder it; it can\'t be removed or turned off.';
                  const buf = edits[row.id] ?? {};
                  const curValue     = buf.value     ?? row.value;
                  const curLabel     = buf.label     ?? row.label;
                  const curSortOrder = buf.sortOrder ?? row.sortOrder;
                  const dirty =
                    curValue     !== row.value ||
                    curLabel     !== row.label ||
                    curSortOrder !== row.sortOrder;
                  const draggingIndex = orderedRows.findIndex((r) => r.id === draggingRowId);
                  const dropRowClass =
                    dropTargetRowId !== row.id || draggingIndex === rowIndex
                      ? ''
                      : draggingIndex < rowIndex ? styles.dropBelow : styles.dropAbove;
                  return (
                    <tr
                      key={row.id}
                      className={`${draggingRowId === row.id ? styles.dragging : ''} ${dropRowClass}`}
                      onDragOver={(e) => {
                        if (!draggingRowId) return;
                        e.preventDefault();
                        if (dropTargetRowId !== row.id) setDropTargetRowId(row.id);
                      }}
                      onDrop={(e) => { e.preventDefault(); handleRowDrop(row.id); }}
                    >
                      {canEdit && (
                        <td className={styles.handleCell}>
                          <span
                            className={styles.dragHandle}
                            draggable={!isReordering}
                            title="Drag to reorder"
                            aria-hidden
                            onDragStart={(e) => {
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', row.id);
                              const rowElement = e.currentTarget.closest('tr');
                              if (rowElement) e.dataTransfer.setDragImage(rowElement, 16, 16);
                              setDraggingRowId(row.id);
                            }}
                            onDragEnd={() => { setDraggingRowId(null); setDropTargetRowId(null); }}
                          >
                            <GripVertical size={14} strokeWidth={1.75} />
                          </span>
                        </td>
                      )}
                      <td>
                        <input
                          className={styles.input}
                          value={curValue}
                          disabled={!canEdit || updateOpt.isPending || lockedRow}
                          title={lockedRow ? lockHint : undefined}
                          onChange={(e) => setEdits((s) => ({
                            ...s, [row.id]: { ...s[row.id], value: e.target.value },
                          }))}
                          onBlur={() => commitRow(row)}
                          onKeyDown={(e) => { if (e.key === 'Enter') commitRow(row); }}
                        />
                      </td>
                      <td>
                        <input
                          className={styles.input}
                          value={curLabel}
                          disabled={!canEdit || updateOpt.isPending}
                          onChange={(e) => setEdits((s) => ({
                            ...s, [row.id]: { ...s[row.id], label: e.target.value },
                          }))}
                          onBlur={() => commitRow(row)}
                          onKeyDown={(e) => { if (e.key === 'Enter') commitRow(row); }}
                        />
                      </td>
                      <td>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                          title={lockedRow ? lockHint : undefined}>
                          <input
                            type="checkbox"
                            checked={row.active}
                            disabled={!canEdit || updateOpt.isPending || lockedRow}
                            onChange={() => toggleActive(row)}
                          />
                          <span className="text-[11.5px] text-ink-muted">
                            {row.active ? 'Yes' : 'No'}
                          </span>
                        </label>
                      </td>
                      {canEdit && (
                        <td>
                          <div className={styles.rowActions}>
                          <button
                            type="button"
                            className={`${styles.editBtn} ${styles.moveBtn}`}
                            disabled={isReordering || rowIndex === 0}
                            onClick={() => void moveRow(rowIndex, rowIndex - 1)}
                            aria-label={`Move ${row.label} up`}
                            title="Move up"
                          >
                            <ArrowUp size={14} strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            className={`${styles.editBtn} ${styles.moveBtn}`}
                            disabled={isReordering || rowIndex === orderedRows.length - 1}
                            onClick={() => void moveRow(rowIndex, rowIndex + 1)}
                            aria-label={`Move ${row.label} down`}
                            title="Move down"
                          >
                            <ArrowDown size={14} strokeWidth={1.75} />
                          </button>
                          {dirty && (
                            <button
                              type="button"
                              className={styles.editBtn}
                              disabled={updateOpt.isPending}
                              onClick={() => commitRow(row)}
                            >
                              Save
                            </button>
                          )}
                          {lockedRow ? (
                            <span
                              title={lockHint}
                              aria-label={lockHint}
                              className="inline-flex p-1 text-ink-muted"
                            >
                              <Lock size={14} strokeWidth={1.75} />
                            </span>
                          ) : (
                          <button
                            type="button"
                            className={styles.editBtn}
                            disabled={deleteOpt.isPending}
                            onClick={() => removeRow(row)}
                            aria-label="Delete option"
                          >
                            <Trash2 size={14} strokeWidth={1.75} />
                          </button>
                          )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}

          {category === 'payment_method' && (
            <div
              className={`flex items-center gap-2 bg-surface-2 px-4 py-3 text-[11.5px] text-ink-muted${
                rows.length > 0 ? ' border-t border-border-subtle' : ''
              }`}
            >
              <Lock size={14} strokeWidth={1.75} />
              <span>
                These four are core methods wired to order logic — rename or
                reorder them anytime, but they can&apos;t be removed, turned
                off, or added to. Banks, online types and installment plans
                are managed in the cards below.
              </span>
            </div>
          )}
          {canEdit && category !== 'payment_method' && (
            <div
              className={`grid grid-cols-[1fr_1.5fr_auto] gap-2 bg-surface-2 px-4 py-3${
                rows.length > 0 ? ' border-t border-border-subtle' : ''
              }`}
            >
              <input
                className={styles.input}
                placeholder="Value (e.g. NEW)"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
              />
              <input
                className={styles.input}
                placeholder="Label (e.g. New customer)"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
              />
              <Button
                variant="primary"
                onClick={() => void addRow()}
                disabled={createOpt.isPending || updateOpt.isPending}
              >
                <Plus size={14} strokeWidth={1.75} />
                Add
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const VenuesSection = (_props: { canEdit: boolean }) => {
  const venues = useVenues();

  return (
    <section className={styles.anchor}>
      <div className={styles.banner} style={{ marginBottom: 10 }}>
        Venues come from two places. Exhibition venues are maintained in{' '}
        <Link
          to="/projects?view=maintenance"
          className="font-semibold text-primary underline underline-offset-2"
        >
          Project Maintenance
        </Link>
        . Showroom venues come from warehouses marked as a Showroom — set the
        Showroom flag and its Venue name in Warehouses. This list is read-only;
        add, rename, or deactivate each one where it lives.
      </div>

      {venues.isError && <LoadError what="the venue list" error={venues.error} />}

      <DataTable<VenueRow>
        tableId="so-maint-venues"
        exportName="venues"
        exportXlsx
        columns={[
          { key: 'name', label: 'Name', getValue: (v) => v.name, render: (v) => <strong className="font-semibold text-ink">{v.name}</strong> },
          {
            key: 'origin', label: 'Origin', getValue: (v) => (v.origin === 'SHOWROOM' ? 'Showroom' : 'Exhibition'),
            render: (v) => (
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                  v.origin === 'SHOWROOM' ? 'bg-surface-2 text-ink-secondary' : 'bg-primary-soft text-primary-ink'
                }`}
                title={v.origin === 'SHOWROOM' ? 'From a warehouse marked as a Showroom' : 'From the Project Maintenance venue master'}
              >
                {v.origin === 'SHOWROOM' ? 'Showroom' : 'Exhibition'}
              </span>
            ),
          },
          { key: 'state', label: 'State', getValue: (v) => v.state ?? '', render: (v) => v.state ?? '—' },
          {
            key: 'status', label: 'Status', getValue: (v) => (v.active ? 'Active' : 'Inactive'),
            render: (v) => (
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                  v.active ? 'bg-primary-soft text-primary-ink' : 'bg-surface-2 text-ink-muted'
                }`}
              >
                {v.active ? 'Active' : 'Inactive'}
              </span>
            ),
          },
        ]}
        rows={venues.data ?? (venues.isError ? [] : null)}
        loading={venues.isLoading}
        emptyLabel="No venues yet — add exhibition venues in Project Maintenance, or mark a warehouse as a Showroom and give it a Venue name."
        getRowKey={(v) => v.id}
      />
    </section>
  );
};

