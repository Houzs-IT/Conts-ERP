import { Plus } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { ADD_LINE_LABEL } from '../lib/add-line-handoff';
import styles from './AddLineButton.module.css';

export type AddLineButtonProps = {
  onClick: () => void;
  variant?: 'block' | 'ghost';
  size?: 'sm' | 'md';
  disabled?: boolean;
  label?: string;
};

export function AddLineButton({
  onClick,
  variant = 'block',
  size = 'sm',
  disabled = false,
  label = ADD_LINE_LABEL,
}: AddLineButtonProps) {
  if (variant === 'ghost') {
    return (
      <Button variant="ghost" size={size} onClick={onClick} disabled={disabled}>
        <Plus size={14} strokeWidth={1.75} /> {label}
      </Button>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={styles.block}>
      <Plus size={16} strokeWidth={1.75} /> {label}
    </button>
  );
}
