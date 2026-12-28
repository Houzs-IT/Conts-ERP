import { Badge } from '../../../components/Badge';
import { STATUS_TONES } from '../lib/status-pill';
import styles from './StatusPill.module.css';

export type HoldChipProps = {
  onHold: boolean | null | undefined;
  reason?: string | null;
  className?: string;
};

export function HoldChip({ onHold, reason, className }: HoldChipProps) {
  if (onHold !== true) return null;
  const { bg, fg } = STATUS_TONES.pending;
  const label = 'Hold';
  return (
    <span
      className={`${styles.pill} ${className ?? ''}`}
      style={{ background: bg, color: fg }}
      title={reason ? `On hold: ${reason}` : 'On hold'}
    >
      {label}
    </span>
  );
}

export type HoldFields = {
  on_hold?: boolean | null;
  hold_reason?: string | null;
  held_at?: string | null;
  held_by?: string | null;
};

export function rowIsHeld(row: HoldFields & { status?: string | null } | null | undefined): boolean {
  if (!row) return false;
  if (row.on_hold === true) return true;
  return String(row.status ?? '').toUpperCase() === 'ON_HOLD';
}

export function StatusWithHold({ tone, label, row, size = "xs" }: {
  tone: "success" | "warning" | "error" | "neutral";
  label: string;
  row: HoldFields;
  size?: "xs" | "sm";
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={tone} size={size}>{label}</Badge>
      <HoldChip onHold={row.on_hold} reason={row.hold_reason} />
    </span>
  );
}
