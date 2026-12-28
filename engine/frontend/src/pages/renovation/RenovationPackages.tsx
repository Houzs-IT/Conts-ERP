import { isBoolean, isString, oneOf, useListMemory } from '../../hooks/useListMemory';
import { useMemo, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileDown, Plus } from 'lucide-react';
import { PageHeader } from '../../components/Layout';
import { Button } from '../../components/Button';
import { DataTable } from '../../components/DataTable';
import type { Column } from '../../components/dataTableTypes';
import { FilterPills } from '../../components/FilterPills';
import { StatCard } from '../../components/StatCard';
import { ModalOverlay } from '../../components/scm-v2/DocumentRelationshipMapModal';
import { useAuth } from '../../auth/AuthContext';
import { refusalOf } from '../../lib/renovation/api';
import { KIND_LABEL, kindHasAreas, STATUS_LABEL, usePackages, type PackageKind, type PackageRow, type PackageStatus } from '../../lib/renovation/renovationPackagesApi';
import { fmtDate, inputCls, rm } from './shared';
import { KindPill, PackageStatusPill, SlaPill } from './renovationPackageParts';
import { cn } from '../../lib/utils';

const COLUMNS: Column<PackageRow>[] = [
  { key: 'kind', label: 'Type', width: '110px', getValue: (pkg) => KIND_LABEL[pkg.kind], render: (pkg) => <KindPill kind={pkg.kind} /> },
  { key: 'code', label: 'Code', alwaysVisible: true, getValue: (r) => r.code, disableFilter: true, render: (r) => <span className="font-mono font-semibold text-primary">{r.code}</span> },
  { key: 'name', label: 'Name', getValue: (r) => r.name, render: (r) => <span className="font-semibold">{r.name}</span> },
  { key: 'building', label: 'Building', getValue: (r) => r.building || 'Any', render: (r) => <span className="text-ink-secondary">{r.building || 'Any'}</span> },
  { key: 'areas', label: 'Areas', align: 'right', width: '80px', getValue: (r) => r.areas, disableFilter: true, render: (r) => <span className="tabular-nums">{r.areas}</span> },
  { key: 'lines', label: 'Lines', align: 'right', width: '80px', getValue: (r) => r.lines, disableFilter: true, render: (r) => <span className="tabular-nums">{r.lines}</span> },
  { key: 'total', label: 'At SKU price', align: 'right', getValue: (r) => r.totalSen, exportValue: (r) => r.totalSen / 100, disableFilter: true,
    render: (r) => <span className="tabular-nums">{rm(r.totalSen)}</span> },
  { key: 'sla', label: 'SLA', width: '100px', getValue: (r) => (r.slaSet ? 'Set' : 'Not set'), render: (r) => <SlaPill set={r.slaSet} /> },
  { key: 'used', label: 'Used', align: 'right', width: '80px', getValue: (r) => r.used, disableFilter: true, render: (r) => <span className="tabular-nums">{r.used}</span> },
  { key: 'status', label: 'Status', width: '110px', getValue: (r) => STATUS_LABEL[r.status], render: (r) => <PackageStatusPill status={r.status} /> },
  { key: 'updated', label: 'Updated', width: '130px', getValue: (r) => r.updatedAt, filterType: 'date', dateValue: (r) => r.updatedAt.slice(0, 10), filterLabel: fmtDate,
    render: (r) => <span className="whitespace-nowrap text-ink-secondary">{fmtDate(r.updatedAt)}</span> },
];

const PACKAGE_KINDS: PackageKind[] = ['PACKAGE', 'KIT', 'PACKAGE_KIT'];
const STATUS_FILTERS: Array<{ value: '' | PackageStatus; label: string }> = [
  { value: '', label: 'All' },
  ...(['ACTIVE', 'DRAFT', 'INACTIVE'] as const).map((packageStatus) => ({ value: packageStatus, label: STATUS_LABEL[packageStatus] })),
];

/** "Save from a sales order": the sales order number to open; the Save as package button waits on its page. */
function SaveFromSoDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement {
  const navigate = useNavigate();
  const [docNo, setDocNo] = useState('');
  const go = () => { const d = docNo.trim().toUpperCase(); if (d) navigate(`/scm/sales-orders/${encodeURIComponent(d)}?savePackage=1`); };
  return (
    <ModalOverlay open={open} onClose={onClose} title="Save from a sales order" icon={<FileDown size={16} />}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!docNo.trim()} onClick={go}>Open sales order</Button></div>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-secondary">Open a finished sales order and press <b>Save as package</b> there: tick the areas and lines to keep, give it a code and a name. Quantities and SLA days are copied, prices are not.</p>
        <label className="flex flex-col gap-1 text-[12px] text-ink-muted">Sales order number
          <input autoFocus className={inputCls} value={docNo} placeholder="e.g. TC-SO-2611-007" onChange={(e) => setDocNo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') go(); }} />
        </label>
      </div>
    </ModalOverlay>
  );
}

export function RenovationPackages(): ReactElement {
  const navigate = useNavigate();
  const { can } = useAuth();
  const list = usePackages();
  const [q, setQ] = useListMemory('packages', 'q', '', isString);
  const [kind, setKind] = useListMemory<'' | PackageKind>('packages', 'kind', '', oneOf('', 'PACKAGE', 'KIT', 'PACKAGE_KIT'));
  const [status, setStatus] = useListMemory<'' | PackageStatus>('packages', 'status', '', oneOf('', 'DRAFT', 'ACTIVE', 'INACTIVE'));
  const [fromSo, setFromSo] = useListMemory('packages', 'fromSo', false, isBoolean);
  const all = useMemo(() => list.data?.packages ?? [], [list.data]);
  const packagesInAnyStatus = useMemo(() => {
    const words = q.trim().toLowerCase();
    return all.filter((pkg) => (!kind || pkg.kind === kind)
      && (!words || `${pkg.code} ${pkg.name} ${pkg.building}`.toLowerCase().includes(words)));
  }, [all, q, kind]);
  const rows = useMemo(() => packagesInAnyStatus.filter((pkg) => !status || pkg.status === status), [packagesInAnyStatus, status]);
  const active = all.filter((r) => r.status === 'ACTIVE');
  const pending = list.isLoading;
  const failed = { failed: Boolean(list.error), onRetry: () => void list.refetch() };
  const canEdit = can('scm.renovation.quote');
  return (
    <div>
      <PageHeader
        eyebrow="Sales order"
        title="Packages"
        description="Packages (a whole unit, by area) and kits (a few items together). Sales find the active ones in the sales order and VO product search."
        primaryAction={canEdit ? <Button variant="primary" icon={<Plus size={14} />} onClick={() => navigate('/scm/renovation/packages/new')}>New package</Button> : undefined}
        actions={canEdit ? <Button variant="secondary" icon={<FileDown size={14} />} onClick={() => setFromSo(true)}>Save from a sales order</Button> : undefined}
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <StatCard compact pending={pending} {...failed} label="Active packages" value={String(active.filter((r) => kindHasAreas(r.kind)).length)} subtitle="Offered in the SO search" active />
        <StatCard compact pending={pending} {...failed} label="Active kits" value={String(active.filter((r) => r.kind === 'KIT').length)} subtitle="Kits of a few items" />
        <StatCard compact pending={pending} {...failed} label="Used" value={String(all.reduce((s, r) => s + r.used, 0))} subtitle="Variation orders that took one" />
        <StatCard compact pending={pending} {...failed} label="No SLA yet" value={String(active.filter((r) => !r.slaSet).length)} subtitle="Active ones without SLA days" tone="error" />
      </div>
      <DataTable<PackageRow>
        tableId="renovation-packages"
        documentLabel="Packages"
        exportName="packages"
        rows={rows}
        loading={list.isLoading}
        error={list.error ? refusalOf(list.error).message : null}
        columns={COLUMNS}
        getRowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/scm/renovation/packages/${r.id}`)}
        mobileCard={{ primary: 'code', sub: 'name', state: 'status', cells: ['kind', 'lines', 'total'] }}
        emptyLabel={q || kind || status ? 'Nothing matches.' : 'No packages yet.'}
        toolbarFilters={(
          <>
            <select aria-label="Type" className={cn(inputCls, 'w-full max-sm:h-11 sm:h-8 sm:w-auto')} value={kind}
              onChange={(event) => setKind(PACKAGE_KINDS.find((packageKind) => packageKind === event.target.value) ?? '')}>
              <option value="">Type: All</option>
              {PACKAGE_KINDS.map((packageKind) => <option key={packageKind} value={packageKind}>Type: {KIND_LABEL[packageKind]}</option>)}
            </select>
            <div className="max-w-full sm:-mt-1">
              <FilterPills value={status} onChange={setStatus} options={STATUS_FILTERS.map((statusFilter) => ({
                ...statusFilter,
                count: !list.data ? undefined : packagesInAnyStatus.filter((pkg) => !statusFilter.value || pkg.status === statusFilter.value).length,
              }))} />
            </div>
          </>
        )}
        search={{ value: q, onChange: setQ, placeholder: 'Search code, name or building', scope: 'server', totalRecords: rows.length, countPending: list.isLoading }}
      />
      <SaveFromSoDialog open={fromSo} onClose={() => setFromSo(false)} />
    </div>
  );
}
