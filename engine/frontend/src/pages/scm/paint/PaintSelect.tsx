import { useMemo, type ReactElement } from 'react';
import { SearchableSelect } from '../../../vendor/scm/components/SearchableSelect';
import type { PaintOption } from './paintLineTypes';
import styles from './PaintLineBlock.module.css';

export function PaintSelect({ id, value, paints, onChange }: {
  id: string;
  value: string;
  paints: PaintOption[];
  onChange: (key: string) => void;
}): ReactElement {
  const options = useMemo(() => {
    const choices = paints.map((paint) => ({ value: paint.key, label: paint.name }));
    if (!paints.some((paint) => paint.key === value)) choices.push({ value, label: value });
    return choices;
  }, [paints, value]);
  return (
    <div id={id} className={styles.field}>
      <span className={styles.label} aria-hidden="true">Paint</span>
      <SearchableSelect ariaLabel="Paint" className={styles.control} wrapLabels value={value} options={options} onChange={onChange} />
    </div>
  );
}
