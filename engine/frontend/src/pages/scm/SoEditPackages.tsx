import { useState, type ReactElement } from 'react';
import { Package } from 'lucide-react';
import { Button } from '../../components/Button';
import { PackageConfirmDialog, PackagePickerDialog, type PackageAdd } from '../renovation/renovationPackagePick';
import { usePackages } from '../../lib/renovation/renovationPackagesApi';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';

export function SoEditPackages({ packageOfStagedRow, defaultArea, isDisabled, onAdd, onRemove }: {
  packageOfStagedRow: Readonly<Record<string, string>>;
  defaultArea: string;
  isDisabled: boolean;
  onAdd: (added: PackageAdd, replacedPackageId: string | null) => void;
  onRemove: (packageId: string) => void;
}): ReactElement {
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [packageIdToConfirm, setPackageIdToConfirm] = useState<string | null>(null);
  const [packageIdToSwap, setPackageIdToSwap] = useState<string | null>(null);
  const packageList = usePackages();
  const stagedPackageIds = Object.values(packageOfStagedRow);
  const packagesOnForm = [...new Set(stagedPackageIds)].map((packageId) => {
    const savedPackage = (packageList.data?.packages ?? []).find((pkg) => pkg.id === packageId);
    return {
      packageId,
      label: savedPackage ? `${savedPackage.code} · ${savedPackage.name}` : 'Package',
      lineCount: stagedPackageIds.filter((stagedPackageId) => stagedPackageId === packageId).length,
    };
  });
  const closeDialogs = () => { setIsPickerOpen(false); setPackageIdToConfirm(null); setPackageIdToSwap(null); };
  const confirmRemove = async (packageId: string, label: string, lineCount: number) => {
    const proceed = await serviceConfirm({ title: `Remove ${label}?`, body: `Its ${lineCount} new line${lineCount === 1 ? '' : 's'} come off this order, with any changes made to them.`, confirmLabel: 'Remove lines', danger: true });
    if (proceed) onRemove(packageId);
  };
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
        {packagesOnForm.map((onForm) => (
          <div key={onForm.packageId} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-1) var(--space-1) var(--space-1) var(--space-3)', border: '1px solid var(--line)', borderRadius: 'var(--radius-md)', background: 'var(--c-cream)', fontSize: 'var(--fs-13)', color: 'var(--fg)' }}>
            <Package size={14} aria-hidden="true" />
            <span><strong>{onForm.label}</strong> · {onForm.lineCount} line{onForm.lineCount === 1 ? '' : 's'}</span>
            <Button variant="secondary" className="min-h-11" disabled={isDisabled} onClick={() => { setPackageIdToSwap(onForm.packageId); setIsPickerOpen(true); }} aria-label={`Swap ${onForm.label} for another package`}>Swap</Button>
            <Button variant="secondary" className="min-h-11" disabled={isDisabled} onClick={() => { void confirmRemove(onForm.packageId, onForm.label, onForm.lineCount); }} aria-label={`Remove ${onForm.label}`}>Remove</Button>
          </div>
        ))}
        <Button variant="secondary" icon={<Package size={15} aria-hidden="true" />} disabled={isDisabled} onClick={() => { setPackageIdToSwap(null); setIsPickerOpen(true); }}>From package</Button>
      </div>
      <PackagePickerDialog open={isPickerOpen} onClose={closeDialogs} onPick={(hit) => { setIsPickerOpen(false); setPackageIdToConfirm(hit.id); }} />
      <PackageConfirmDialog packageId={packageIdToConfirm} defaultArea={defaultArea} onClose={closeDialogs} onAdd={(added) => { onAdd(added, packageIdToSwap); closeDialogs(); }} />
    </>
  );
}
