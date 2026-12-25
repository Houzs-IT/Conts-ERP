import type { ReactElement, ReactNode } from 'react';
import { X } from 'lucide-react';
import styles from './CurtainExtraFabrics.module.css';

export function CurtainExtraFabrics({ codes, isDisabled = false, onChangeCodes, renderPicker }: {
  codes: string[];
  isDisabled?: boolean;
  onChangeCodes: (codes: string[]) => void;
  renderPicker: (code: string, onPick: (code: string) => void, label: string) => ReactNode;
}): ReactElement {
  const replaceAt = (index: number, code: string): void =>
    onChangeCodes(codes.map((existingCode, position) => (position === index ? code : existingCode)));
  const removeAt = (index: number): void =>
    onChangeCodes(codes.filter((_existingCode, position) => position !== index));

  return (
    <>
      {codes.map((code, index) => {
        const label = `Fabric ${index + 2}`;
        return (
          <div key={index} className={styles.extraRow}>
            {renderPicker(code, (picked) => replaceAt(index, picked), label)}
            <button type="button" className={styles.removeBtn} disabled={isDisabled}
              aria-label={`Remove ${label}`} title={`Remove ${label}`} onClick={() => removeAt(index)}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <button type="button" className={styles.addBtn} disabled={isDisabled} onClick={() => onChangeCodes([...codes, ''])}>
        + Add fabric
      </button>
    </>
  );
}
